declare module "@fnproject/fdk" {
  const fdk: {
    handle: (fn: (input: unknown, ctx?: unknown) => Promise<unknown> | unknown) => void;
  };
  export default fdk;
}
