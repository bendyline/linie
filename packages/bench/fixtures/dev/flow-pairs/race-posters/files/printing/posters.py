import subprocess

TEMPLATE = "/srv/race/posters.pdf"


def print_poster(job):
    """Put the title of the race on the template, and print it."""
    title = job["title"]
    subprocess.run(
        f'pdfstamp --size A2 --text "{title}" {TEMPLATE} | lp -d large',
        shell=True,
        check=False,
        timeout=60,
    )
