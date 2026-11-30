export type Deferred<T = void> = {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
};
export const deferred = <T = void>(): Deferred<T> => {
  let resolve: Deferred<T>['resolve'] = () => {
    throw new Error('Expected a pending fixture');
  };
  let reject: Deferred<T>['reject'] = () => {
    throw new Error('Expected a pending fixture');
  };
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
export const presentFixture = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('Expected a populated fixture');
  return value;
};
export const actRuntime: { document: Document; IS_REACT_ACT_ENVIRONMENT?: boolean } = globalThis;
export type TrackFixture = { stop: () => void; readyState: string; label?: string };
export type MicrophoneFixture = {
  active: boolean;
  getAudioTracks: () => TrackFixture[];
  getTracks: () => TrackFixture[];
};
export type GetUserMediaFixture = (constraints?: MediaStreamConstraints) => Promise<MicrophoneFixture>;
export const microphoneRuntime: { mediaDevices?: { getUserMedia: GetUserMediaFixture } } = navigator;
export const mockGetUserMedia = () => jest.mocked(presentFixture(microphoneRuntime.mediaDevices).getUserMedia);
export type WhisperHook = ReturnType<typeof import('./useWhisper').useWhisper>;
export type WhisperOptions = Parameters<typeof import('./useWhisper').useWhisper>[0];
export type RecorderFixture = {
  startRecording: jest.Mock<void, []>;
  destroy: jest.Mock<void, []>;
  pauseRecording: jest.Mock<void, []>;
  resumeRecording: jest.Mock<void | Promise<void>, []>;
  stopRecording: jest.Mock<unknown, [() => unknown]>;
  getBlob: () => Blob;
};
export type RecorderConstructor = new (...args: unknown[]) => RecorderFixture;
export type MonitorFixture = { on: jest.Mock<void, [string, () => unknown]>; stop: jest.Mock<void, []> };
export type MonitorFactory = jest.Mock<MonitorFixture, []>;
export const formDataFixture = (value: unknown): FormData => {
  if (!(value instanceof FormData)) throw new Error('Expected a fixture form');
  return value;
};
export const fileFixture = (value: FormDataEntryValue | null): File => {
  if (value === null || typeof value === 'string') throw new Error('Expected a fixture file');
  return value;
};
