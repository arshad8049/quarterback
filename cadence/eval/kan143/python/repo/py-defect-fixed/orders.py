"""Order entry (illustrative example)."""


def update_quantity(order, quantity):
    if quantity <= 0:
        raise ValueError("quantity must be positive")
    updated = dict(order)
    updated["quantity"] = quantity
    return updated


def create_order(sku, quantity):
    if quantity <= 0:
        raise ValueError("quantity must be positive")
    return {"sku": sku, "quantity": quantity}
