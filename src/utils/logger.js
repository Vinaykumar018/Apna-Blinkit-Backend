function write(level, event, fields = {}) {
  const output = {
    timestamp: new Date().toISOString(),
    level,
    event,
    ...fields,
  };
  return console[level](JSON.stringify(output));
}

function info(event, fields) {
  return write("log", event, fields);
}

function error(event, fields) {
  return write("error", event, fields);
}

module.exports = { info, error };
