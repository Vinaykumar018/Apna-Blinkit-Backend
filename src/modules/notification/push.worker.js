const env = require("../../config/env");
const logger = require("../../utils/logger");
const repo = require("./notification.repository");

const EXPO_URL = "https://exp.host/--/api/v2/push/";
const PREVIEWS = {
  vendor_order_created: { title: "New shop order", body: "Open the Vendor App to review your orders." },
  rider_assignment: { title: "New delivery assignment", body: "Open the Rider App to review your assignments." },
};
const RECEIPT_WAIT_SECONDS = 15 * 60;
const RECEIPT_DEADLINE_MS = 23 * 60 * 60 * 1000;

async function expo(path, payload) {
  try {
    const response = await fetch(EXPO_URL + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(env.push.expoAccessToken && { Authorization: `Bearer ${env.push.expoAccessToken}` }),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });
    if (!response.ok) {
      return { error: `HTTP_${response.status}`, retry: response.status === 429 || response.status >= 500 };
    }
    return { data: (await response.json()).data };
  } catch {
    return { error: "EXPO_UNAVAILABLE", retry: true };
  }
}

function providerError(data) {
  const code = data?.details?.error;
  const known = ["DeviceNotRegistered", "MessageTooBig", "MessageRateExceeded", "MismatchSenderId", "InvalidCredentials"];
  return known.includes(code) ? code : "EXPO_RESPONSE_ERROR";
}

async function send(job) {
  const target = await repo.readTarget(job);
  if (!target?.current || target.ttl <= 0) {
    return repo.finish(job, { status: "skipped", error: "NO_LONGER_ACTIONABLE" });
  }

  const response = await expo("send", {
    to: target.token, ...PREVIEWS[target.kind], ttl: target.ttl,
    data: { notificationId: job.notificationId },
  });
  const ticket = Array.isArray(response.data) ? response.data[0] : response.data;
  if (ticket?.status === "ok" && typeof ticket.id === "string" && ticket.id) {
    return repo.finish(job, {
      status: "receipt_pending", delay: RECEIPT_WAIT_SECONDS, ticketId: ticket.id, attempted: true,
    });
  }

  const error = response.error ?? providerError(ticket);
  const delay = 15 * 2 ** job.attempts;
  if ((response.retry || error === "MessageRateExceeded") && job.attempts < 3 && delay < target.ttl) {
    return repo.finish(job, { status: "queued", delay, error, attempted: true });
  }
  if (error === "DeviceNotRegistered") await repo.disableUnregisteredDevice(job, target.registered_at);
  return repo.finish(job, { status: "failed", error, attempted: true });
}

async function checkReceipt(job) {
  if (Date.now() - new Date(job.submittedAt).getTime() >= RECEIPT_DEADLINE_MS) {
    return repo.finish(job, { status: "failed", error: "RECEIPT_TIMEOUT" });
  }
  const response = await expo("getReceipts", { ids: [job.ticketId] });
  const receipt = response.data?.[job.ticketId];
  if (receipt?.status === "ok") return repo.finish(job, { status: "provider_accepted" });
  if (response.retry || (!receipt && !response.error)) {
    return repo.finish(job, { status: "receipt_pending", delay: RECEIPT_WAIT_SECONDS, error: response.error });
  }
  const error = response.error ?? providerError(receipt);
  if (error === "DeviceNotRegistered") await repo.disableUnregisteredDevice(job, job.submittedAt);
  return repo.finish(job, { status: "failed", error });
}

async function processNextPushDelivery() {
  const job = await repo.claim();
  if (!job) return false;
  if (job.status === "receipt_pending") await checkReceipt(job);
  else await send(job);
  return true;
}

function startPushWorker(server) {
  if (env.push.provider !== "expo") return;
  let running = false;
  let closed = false;
  async function drain() {
    if (running || closed) return;
    running = true;
    try {
      for (let i = 0; i < 10 && !closed; i++) {
        if (!(await processNextPushDelivery())) break;
      }
    } catch (error) {
      logger.error("push.drain_failed", { errorCode: error.code });
    } finally {
      running = false;
    }
  }
  const timer = setInterval(drain, 5000).unref();
  server.once("close", () => {
    closed = true;
    clearInterval(timer);
  });
  void drain();
}

module.exports = { startPushWorker, processNextPushDelivery };
