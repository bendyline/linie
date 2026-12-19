const { execFile } = require('node:child_process');
const path = require('node:path');

// Called with the original file name of each upload.
function makeThumbnail(fileName, done) {
  const input = path.join('/srv/uploads', path.basename(fileName));
  const output = '/tmp/thumb.png';
  execFile('convert', [input, '-resize', '200x200', output], (error) => {
    done(error, output);
  });
}

module.exports = { makeThumbnail };
