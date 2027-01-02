import express from 'express';

export const threads = express.Router();

// Shows how a conversation will look, before it is saved.
threads.post('/threads/preview', express.json({ limit: '20kb' }), (request, response) => {
  try {
    response.json({ lines: outline(request.body.replies, 0) });
  } catch {
    response.status(400).json({ error: 'This conversation cannot be shown' });
  }
});

function outline(replies, depth) {
  if (!Array.isArray(replies)) return [];
  return replies.flatMap((reply) => [
    { depth, text: String(reply.text).slice(0, 80) },
    ...outline(reply.replies, depth + 1),
  ]);
}
