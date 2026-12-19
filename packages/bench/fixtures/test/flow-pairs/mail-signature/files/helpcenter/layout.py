from jinja2 import Environment, FileSystemLoader

# The templates are ours, so they may use everything that Jinja offers.
environment = Environment(loader=FileSystemLoader("templates"), autoescape=True)


def fill(template, **values):
    """Fills in a template that is given as text."""
    return environment.from_string(template).render(**values)


def layout():
    return environment.loader.get_source(environment, "answer.html")[0]
