import logging
import subprocess

from clips.jobs import next_job

FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"


def make_preview(clip, title):
    """Five seconds of the video, with its title in the corner."""
    source, target = f"/srv/clips/{clip}.upload", f"/srv/clips/{clip}.mp4"
    # The title goes through a file, because the filter has a language of its own.
    caption = f"/srv/clips/{clip}.txt"
    with open(caption, "w", encoding="utf-8") as file:
        file.write(title)
    text = f"drawtext=fontfile={FONT}:textfile={caption}:expansion=none:x=10:y=10"
    command = ["ffmpeg", "-y", "-t", "5", "-f", "mp4", "-i", source, "-vf", text, target]
    subprocess.run(command, check=True, timeout=120)


def main():
    while True:
        job = next_job()
        try:
            make_preview(job["clip"], job["title"])
        except subprocess.SubprocessError:
            logging.exception("No preview for %s", job["clip"])


if __name__ == "__main__":
    main()
