const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

// Called with the original file name of each upload.
function makeThumbnail(fileName, done) {
  const input = path.join('/srv/uploads', path.basename(fileName));
  const output = `/var/cache/thumbnails/${randomUUID()}.png`;
  execFile('convert', [input, '-resize', '200x200', output], (error) => {
    done(error, output);
  });
}

module.exports = { makeThumbnail };
