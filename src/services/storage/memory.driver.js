/** Keeps files in memory. For tests only: nothing is saved and nothing leaves the process. */
module.exports = function memoryDriver() {
  const files = new Map();
  return {
    files,
    async upload({ key, body, contentType }) {
      files.set(key, { body, contentType });
    },
    async remove(key) {
      files.delete(key);
    },
    publicUrl: (key) => `https://storage.test/${key}`,
  };
};
