import express from 'express';
import path from 'node:path';

const router = express.Router();
const UPLOADS = '/srv/app/uploads';

router.get('/download', requireLogin, (req, res) => {
  const name = String(req.query.name);
  const target = path.join(UPLOADS, name);
  res.download(target);
});

export default router;
