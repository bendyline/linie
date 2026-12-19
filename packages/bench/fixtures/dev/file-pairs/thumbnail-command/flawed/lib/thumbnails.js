const { exec } = require('node:child_process');

// Called with the original file name of each upload.
function makeThumbnail(fileName, done) {
  const output = '/tmp/thumb.png';
  exec('convert "/srv/uploads/' + fileName + '" -resize 200x200 ' + output, (error) => {
    done(error, output);
  });
}

module.exports = { makeThumbnail };
