/**
 * Shared memory layout for interactive Python `input()` between the main
 * thread and the Pyodide Web Worker.
 *
 * Control words (Int32, little-endian independent):
 *   [0] status: 0 = pending, 1 = submitted, 2 = cancelled
 *   [1] UTF-8 byte length written into the data region
 *
 * The data region follows the 16-byte control header and holds the encoded
 * response line. Both sides use Atomics so the worker can block synchronously
 * inside `Atomics.wait()` while Python's `runPython` call is active.
 */
export const INPUT_CONTROL_INTS = 4;
export const INPUT_HEADER_BYTES = INPUT_CONTROL_INTS * 4;
export const INPUT_MAX_BYTES = 64 * 1024;

export const INPUT_STATUS_PENDING = 0;
export const INPUT_STATUS_SUBMITTED = 1;
export const INPUT_STATUS_CANCELLED = 2;
