def parse_events(text):
    """The titles in an iCalendar file. Raises ValueError for anything else."""
    lines = text.replace("\r\n ", "").splitlines()
    if not lines or lines[0] != "BEGIN:VCALENDAR":
        raise ValueError(f"This is not a calendar: {text[:2000]}")
    return [line[len("SUMMARY:") :] for line in lines if line.startswith("SUMMARY:")][:1000]
