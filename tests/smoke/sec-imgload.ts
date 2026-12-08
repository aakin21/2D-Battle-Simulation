// Lets fakedom images load (with --loader:.png=dataurl): set ART=1 in the environment
if (process.env.ART) (globalThis as any).__fakeImagesLoad = true;
