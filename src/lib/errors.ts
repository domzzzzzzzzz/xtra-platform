export class AppError extends Error {
  constructor(public statusCode: number, public code: string, message: string) {
    super(message);
  }
}
export const notFound = (what = 'Not found') => new AppError(404, 'not_found', what);
export const badRequest = (msg: string, code = 'bad_request') => new AppError(400, code, msg);
export const conflict = (msg: string, code = 'conflict') => new AppError(409, code, msg);
export const forbidden = (msg = 'Not allowed') => new AppError(403, 'forbidden', msg);
/** A guest opening the page or ticket of an event that was cancelled. */
export const eventOff = (event: string, venue: unknown) => new AppError(410, 'event_cancelled', `${venue} cancelled ${event}. Everyone who paid gets their money back, and a message about it.`);
