import subprocess

TEMPLATE = "/srv/race/labels.pdf"


def print_label(job):
    """Put the title of the race on the template, and print it."""
    title = job["title"]
    subprocess.run(
        f'pdfstamp --size A7 --text "{title}" {TEMPLATE} | lp -d labels',
        shell=True,
        check=False,
        timeout=60,
    )
