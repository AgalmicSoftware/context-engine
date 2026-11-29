declare module 'hark' {
  namespace hark {
    interface Monitor {
      on(event: 'speaking' | 'stopped_speaking', listener: () => void): unknown;
      stop?: () => void;
    }
    interface Options {
      threshold?: number;
      interval?: number;
    }
  }
  function hark(stream: MediaStream, options?: hark.Options): hark.Monitor;
  export = hark;
}

declare module 'recordrtc' {
  namespace RecordRTC {
    interface Options {
      type: 'audio';
      mimeType: string;
      recorderType: unknown;
      sampleRate: number;
      numberOfAudioChannels: number;
      timeSlice: number;
      ondataavailable: (blob: Blob) => void;
    }
  }
  class RecordRTC {
    constructor(stream: MediaStream, options: RecordRTC.Options);
    static StereoAudioRecorder: unknown;
    state: string;
    startRecording(): unknown;
    stopRecording(callback: () => void): unknown;
    pauseRecording(): unknown;
    resumeRecording(): unknown;
    getBlob(): Blob | null | undefined;
    destroy(): unknown;
  }
  export = RecordRTC;
}

interface Window {
  webkitAudioContext?: typeof AudioContext;
}
