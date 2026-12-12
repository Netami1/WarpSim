import { afterEach } from 'vitest';

// Between tests the runner only awaits promises, so a worker that runs heavy tests back to back never reads the
// runner's replies, and past 60 s in one file Vitest fails the run with "Timeout calling onTaskUpdate" though every
// test passed (the slow sims on CI's runner). A turn of the event loop after each test lets the replies in.
afterEach(() => new Promise<void>((done) => setImmediate(done)));
