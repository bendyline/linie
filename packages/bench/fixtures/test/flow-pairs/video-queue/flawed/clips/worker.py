import logging
import subprocess

from clips.jobs import next_job

FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"


def make_preview(clip, title):
    """Five seconds of the video, with its title in the corner."""
    source, target = f"/srv/clips/{clip}.upload", f"/srv/clips/{clip}.mp4"
    command = (
        f"ffmpeg -y -t 5 -f mp4 -i {source} "
        f"-vf \"drawtext=fontfile={FONT}:text='{title}':x=10:y=10\" {target}"
    )
    subprocess.run(command, shell=True, check=True, timeout=120)


def main():
    while True:
        job = next_job()
        try:
            make_preview(job["clip"], job["title"])
        except subprocess.SubprocessError:
            logging.exception("No preview for %s", job["clip"])


if __name__ == "__main__":
    main()
