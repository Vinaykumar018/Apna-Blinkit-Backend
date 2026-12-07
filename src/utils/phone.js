/**
 * Normalise an Indian mobile number to +91XXXXXXXXXX, or return null if it is
 * not one. Accepts "9876543210", "09876543210", "919876543210",
 * "+91 98765-43210".
 */
function normalizePhone(input) {
  if (typeof input !== "string") return null;
  let digits = input.replace(/[\s\-().]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return null;
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (!/^[6-9]\d{9}$/.test(digits)) return null;
  return `+91${digits}`;
}

/** "+919876543210" -> "+91******3210" for logs and messages. */
function maskPhone(phone) {
  return phone ? `${phone.slice(0, 3)}******${phone.slice(-4)}` : phone;
}

module.exports = { normalizePhone, maskPhone };
