import express from 'express';
import path from 'node:path';

const router = express.Router();
const UPLOADS = '/srv/app/uploads';

router.get('/download', requireLogin, (req, res) => {
  const name = path.basename(String(req.query.name));
  const target = path.resolve(UPLOADS, name);
  if (path.dirname(target) !== UPLOADS) {
    return res.status(400).end();
  }
  res.download(target);
});

export default router;
