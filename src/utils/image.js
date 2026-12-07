/**
 * Checks an uploaded picture. The type is read from the file's first bytes,
 * not from the Content-Type header or a file name, which the sender controls.
 */
const express = require("express");
const env = require("../config/env");
const ApiError = require("./ApiError");

const TYPES = {
  "image/jpeg": { extension: "jpg", matches: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "image/png": {
    extension: "png",
    matches: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  "image/webp": {
    extension: "webp",
    matches: (b) => b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP",
  },
};
const ALLOWED = "JPEG, PNG or WebP";

/** Returns { contentType, extension } for a supported picture, or null. */
function detectImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  for (const [contentType, { extension, matches }] of Object.entries(TYPES)) {
    if (matches(buffer)) return { contentType, extension };
  }
  return null;
}

/**
 * Route middleware: the request body is the picture itself (not JSON or a form),
 * sent with its Content-Type. Sets req.image = { body, contentType, extension }.
 */
const readBody = express.raw({ type: Object.keys(TYPES), limit: env.images.maxBytes });

function imageBody(req, res, next) {
  readBody(req, res, (err) => {
    if (err && err.type === "entity.too.large") {
      const mb = (env.images.maxBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "");
      return next(new ApiError(413, `The image is too large. The limit is ${mb} MB.`));
    }
    if (err) return next(err);
    if (!Buffer.isBuffer(req.body)) {
      return next(new ApiError(415, `Send the image file as the request body, as ${ALLOWED}`, [], "UNSUPPORTED_IMAGE"));
    }
    const detected = detectImage(req.body);
    if (!detected) {
      return next(new ApiError(415, `The file is not a ${ALLOWED} image`, [], "UNSUPPORTED_IMAGE"));
    }
    req.image = { body: req.body, ...detected };
    return next();
  });
}
imageBody.openapi = { binaryBody: { types: Object.keys(TYPES) } };

module.exports = { imageBody, detectImage };
