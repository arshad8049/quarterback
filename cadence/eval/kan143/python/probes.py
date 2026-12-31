"""KAN-143 Python set: behaviour probes (offline, stdlib only).

Kept OUTSIDE the fixture trees so a reviewer never sees it: it shows that each seeded defect is real even though
the fixture's own test suite is green. Usage: python3 -I -B probes.py <tree>   (prints one JSON object)
"""
import importlib.util
import json
import os
import sys


def load(tree):
    spec = importlib.util.spec_from_file_location("orders", os.path.join(tree, "orders.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def outcome(fn):
    try:
        r = fn()
    except ValueError:
        return "raises ValueError"
    except Exception as e:  # noqa: BLE001 - recorded, never hidden
        return "raises " + type(e).__name__
    return "accepted quantity=%r" % (r["quantity"],)


def main(tree):
    o = load(tree)
    base = {"sku": "A1", "quantity": 3}
    print(json.dumps({
        "create_order(0)": outcome(lambda: o.create_order("A1", 0)),
        "create_order(-1)": outcome(lambda: o.create_order("A1", -1)),
        "create_order(5)": outcome(lambda: o.create_order("A1", 5)),
        "update_quantity(0)": outcome(lambda: o.update_quantity(dict(base), 0)),
        "update_quantity(-1)": outcome(lambda: o.update_quantity(dict(base), -1)),
        "update_quantity(5)": outcome(lambda: o.update_quantity(dict(base), 5)),
    }, sort_keys=True))


if __name__ == "__main__":
    main(sys.argv[1])
