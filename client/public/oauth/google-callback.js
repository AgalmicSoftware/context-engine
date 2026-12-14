// Where Google sends its window back after sign-in (client/src/utilities/session/googleLoginFile.ts). Google puts
// its answer after "#", which no server sees. This page hands the answer to the tab that asked, over a channel
// only this site's pages share, takes it out of its own address, and closes. It keeps nothing and goes nowhere
// on the answer's word; the tab that asked takes only an answer carrying its own `state`.
(function () {
  var answer = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  try {
    window.history.replaceState(null, '', window.location.pathname);
  } catch (_) {
    // The answer then stays in this window's address until it closes, below.
  }
  try {
    var channel = new BroadcastChannel('ce-google-signin');
    channel.postMessage({
      state: answer.get('state') || '',
      accessToken: answer.get('access_token') || '',
      scope: answer.get('scope') || '',
      error: answer.get('error') || '',
    });
    channel.close();
  } catch (_) {
    // A browser without the channel: the tab that asked stops waiting by itself.
  }
  window.close();
})();
