export function listenLocal(server, preferredPort = 3210, allowFallback = true) {
  return new Promise((resolve, reject) => {
    let fallback = false;
    const failed = (error) => {
      if (error.code === 'EACCES' && allowFallback && !fallback) {
        fallback = true;
        server.once('error', failed);
        server.listen(0, '127.0.0.1');
      } else { server.removeListener('listening', ready); reject(error); }
    };
    const ready = () => { server.removeListener('error', failed); resolve(`http://127.0.0.1:${server.address().port}`); };
    server.once('error', failed);
    server.once('listening', ready);
    server.listen(preferredPort, '127.0.0.1');
  });
}
