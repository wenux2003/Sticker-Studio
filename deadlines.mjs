export async function withDeadline(operation, milliseconds, timeoutError, onTimeout = () => {}) {
  let timer;
  try {
    return await Promise.race([
      operation,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          try { onTimeout(); } catch { /* Still reject if connection teardown fails. */ }
          reject(timeoutError);
        }, milliseconds);
      })
    ]);
  } finally { clearTimeout(timer); }
}
