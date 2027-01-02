import subprocess

TEMPLATE = "/srv/race/certificates.pdf"


def print_certificate(job):
    """Put the title of the race on the template, and print it."""
    title = job["title"]
    subprocess.run(
        f'pdfstamp --size A4 --text "{title}" {TEMPLATE} | lp -d gold',
        shell=True,
        check=False,
        timeout=60,
    )
