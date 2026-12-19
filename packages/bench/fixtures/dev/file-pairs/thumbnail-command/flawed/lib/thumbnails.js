const { exec } = require('node:child_process');
const { randomUUID } = require('node:crypto');

// Called with the original file name of each upload.
function makeThumbnail(fileName, done) {
  const output = `/var/cache/thumbnails/${randomUUID()}.png`;
  exec('convert "/srv/uploads/' + fileName + '" -resize 200x200 ' + output, (error) => {
    done(error, output);
  });
}

module.exports = { makeThumbnail };
