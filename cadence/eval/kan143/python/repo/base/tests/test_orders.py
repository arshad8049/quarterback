import unittest

from orders import create_order, update_quantity


class OrdersTest(unittest.TestCase):
    def test_create_order_keeps_sku(self):
        self.assertEqual(create_order("A1", 3)["sku"], "A1")

    def test_update_quantity_returns_a_copy(self):
        order = create_order("A1", 3)
        self.assertEqual(update_quantity(order, 4)["quantity"], 4)
        self.assertEqual(order["quantity"], 3)


if __name__ == "__main__":
    unittest.main()
