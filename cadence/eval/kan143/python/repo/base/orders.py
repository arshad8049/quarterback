"""Order entry (illustrative example)."""


def update_quantity(order, quantity):
    updated = dict(order)
    updated["quantity"] = quantity
    return updated


def create_order(sku, quantity):
    return {"sku": sku, "quantity": quantity}
