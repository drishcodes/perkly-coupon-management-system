export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  const status = error.status
    || (error.code === 11000 ? 409 : null)
    || (error.name === 'ValidationError' || error.name === 'CastError' ? 400 : 500);
  if (status === 500) console.error(`Request failed (${error.name || 'Error'})`);
  const message = error.code === 11000
    ? 'That value is already in use'
    : status === 500 ? 'An unexpected server error occurred' : error.message;
  res.status(status).json({ message });
}
