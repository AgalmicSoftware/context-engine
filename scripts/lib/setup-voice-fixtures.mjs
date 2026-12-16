export const KEY = 'e2e-fixture-openai-key-not-a-credential';
export const OPENAI = 'https://api.openai.com';
const ANSWER_SDP = 'v=0\r\no=voice-smoke-answer\r\n';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

// Stands in for the browser's WebRTC and microphone: the test opens the data channel and plays OpenAI's events.
export const installCallStandIns = () => {
  const voice = { channel: null, peer: null, offers: 0 };
  window.__voiceSmoke = voice;
  class Channel extends EventTarget {
    readyState = 'connecting';
    sent = [];
    send(data) {
      this.sent.push(JSON.parse(data));
    }
    close() {
      this.readyState = 'closed';
    }
  }
  class Peer extends EventTarget {
    connectionState = 'new';
    iceGatheringState = 'new';
    localDescription = null;
    ontrack = null;
    onconnectionstatechange = null;
    constructor() {
      super();
      voice.peer = this;
    }
    addTrack() {}
    createDataChannel() {
      voice.channel = new Channel();
      return voice.channel;
    }
    async createOffer() {
      voice.offers += 1;
      return { type: 'offer', sdp: 'v=0\r\no=voice-smoke-offer\r\n' };
    }
    async setLocalDescription(description) {
      this.localDescription = description;
      this.iceGatheringState = 'complete';
      setTimeout(() => this.dispatchEvent(new Event('icegatheringstatechange')), 10);
    }
    async setRemoteDescription(description) {
      this.remoteDescription = description;
      setTimeout(() => {
        voice.channel.readyState = 'open';
        voice.channel.dispatchEvent(new Event('open'));
        this.connectionState = 'connected';
        this.dispatchEvent(new Event('connectionstatechange'));
      }, 20);
    }
    close() {
      this.connectionState = 'closed';
      void voice.audio?.close();
    }
  }
  window.RTCPeerConnection = Peer;
  voice.deliver = (event) =>
    voice.channel.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(event) }));
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
    configurable: true,
    value: async () => {
      // A signal for the analyser, connected only to the test stream. No microphone or speakers.
      const audio = new AudioContext();
      voice.audio = audio;
      const destination = audio.createMediaStreamDestination();
      const [track] = destination.stream.getAudioTracks();
      voice.mute = (muted) => {
        Object.defineProperty(track, 'muted', { configurable: true, value: muted });
        track.dispatchEvent(new Event(muted ? 'mute' : 'unmute'));
      };
      const oscillator = audio.createOscillator();
      oscillator.type = 'triangle';
      oscillator.connect(destination);
      oscillator.start();
      await audio.resume();
      return destination.stream;
    },
  });
};

export const answerOpenAi = (requests) => async (route) => {
  const request = route.request();
  const { pathname } = new URL(request.url());
  requests.push({ url: request.url(), method: request.method(), headers: request.headers(), body: request.postData() || '' });
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
  const json = (status, body) =>
    route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (pathname === '/v1/models') return json(200, { data: [{ id: 'gpt-realtime-2.1' }, { id: 'gpt-live-1.1' }] });
  if (pathname === '/v1/live/sessions') {
    return json(201, { session: { id: 'live_smoke' }, transport: { type: 'webrtc', sdp: ANSWER_SDP } });
  }
  return json(404, { error: { message: `No stand-in for ${pathname}.` } });
};
