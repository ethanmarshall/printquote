declare module 'occt-import-js' {
  const factory: (opts?: { locateFile?: (path: string) => string }) => Promise<unknown>;
  export default factory;
}
