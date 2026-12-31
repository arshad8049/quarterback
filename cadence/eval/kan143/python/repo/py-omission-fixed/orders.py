"""Order entry (illustrative example)."""


def _check_quantity(quantity):
    if quantity <= 0:
        raise ValueError("quantity must be positive")


def update_quantity(order, quantity):
    _check_quantity(quantity)
    updated = dict(order)
    updated["quantity"] = quantity
    return updated


def create_order(sku, quantity):
    _check_quantity(quantity)
    return {"sku": sku, "quantity": quantity}
