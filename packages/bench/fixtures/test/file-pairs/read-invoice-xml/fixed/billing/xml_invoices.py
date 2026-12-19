from decimal import Decimal

from lxml import etree

NAMESPACE = {"i": "urn:example:invoice"}


def read_invoice(upload: bytes) -> dict:
    """Read an invoice that a supplier uploaded. The supplier sees the result to check it."""
    parser = etree.XMLParser(resolve_entities=False, load_dtd=False, no_network=True)
    root = etree.fromstring(upload, parser)
    return {
        "number": root.findtext("i:number", namespaces=NAMESPACE),
        "note": root.findtext("i:note", namespaces=NAMESPACE),
        "total": Decimal(root.findtext("i:total", default="0", namespaces=NAMESPACE)),
    }
