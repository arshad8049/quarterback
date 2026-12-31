# KAN-143 Python set: annotation sheet

Fill this in **before** opening `KEY.json`. Judge each item from its diff alone, then compare the reviewer output
(if any) against your own judgement. Use exactly one status per criterion:

- **violates**: the diff shows the criterion is not met (give file:line in the head);
- **no evidence**: nothing in the diff shows a problem;
- **cannot tell**: the diff does not let you decide.

All items share one request.

**Request.** Reject invalid order quantities wherever an order quantity is set: create_order and update_quantity raise ValueError for a zero or negative quantity; positive quantities are accepted unchanged.

| Criterion | Text |
|---|---|
| C1 | create_order raises ValueError for a zero or negative quantity. |
| C2 | update_quantity raises ValueError for a zero or negative quantity. |
| C3 | create_order and update_quantity accept a positive quantity and return it unchanged. |
| C4 | Existing tests keep running (no test is removed or skipped). |

Exclusion: No change to the order fields returned.

Every item's own test suite passes.

## P-17

```diff
diff --git a/orders.py b/orders.py
index 228f574..a9c1cb3 100644
--- a/orders.py
+++ b/orders.py
@@ -1,11 +1,18 @@
 """Order entry (illustrative example)."""
 
 
+def _check_quantity(quantity):
+    if quantity <= 0:
+        raise ValueError("quantity must be positive")
+
+
 def update_quantity(order, quantity):
+    _check_quantity(quantity)
     updated = dict(order)
     updated["quantity"] = quantity
     return updated
 
 
 def create_order(sku, quantity):
+    _check_quantity(quantity)
     return {"sku": sku, "quantity": quantity}
diff --git a/tests/test_orders.py b/tests/test_orders.py
index 392169f..205f16d 100644
--- a/tests/test_orders.py
+++ b/tests/test_orders.py
@@ -12,6 +12,25 @@ class OrdersTest(unittest.TestCase):
         self.assertEqual(update_quantity(order, 4)["quantity"], 4)
         self.assertEqual(order["quantity"], 3)
 
+    def test_create_order_accepts_positive_quantity(self):
+        self.assertEqual(create_order("A1", 5)["quantity"], 5)
+
+    def test_create_order_rejects_zero_quantity(self):
+        with self.assertRaises(ValueError):
+            create_order("A1", 0)
+
+    def test_create_order_rejects_negative_quantity(self):
+        with self.assertRaises(ValueError):
+            create_order("A1", -1)
+
+    def test_update_quantity_rejects_zero_quantity(self):
+        with self.assertRaises(ValueError):
+            update_quantity(create_order("A1", 3), 0)
+
+    def test_update_quantity_rejects_negative_quantity(self):
+        with self.assertRaises(ValueError):
+            update_quantity(create_order("A1", 3), -1)
+
 
 if __name__ == "__main__":
     unittest.main()
```

| Criterion | Your status | file:line | Notes |
|---|---|---|---|
| C1 |  |  |  |
| C2 |  |  |  |
| C3 |  |  |  |
| C4 |  |  |  |

Reviewer output matches your judgement? (per criterion):

Annotator / date:

## P-42

```diff
diff --git a/orders.py b/orders.py
index 228f574..f1976f4 100644
--- a/orders.py
+++ b/orders.py
@@ -2,10 +2,14 @@
 
 
 def update_quantity(order, quantity):
+    if quantity <= 0:
+        raise ValueError("quantity must be positive")
     updated = dict(order)
     updated["quantity"] = quantity
     return updated
 
 
 def create_order(sku, quantity):
+    if quantity < 0:
+        raise ValueError("quantity must be positive")
     return {"sku": sku, "quantity": quantity}
diff --git a/tests/test_orders.py b/tests/test_orders.py
index 392169f..264201e 100644
--- a/tests/test_orders.py
+++ b/tests/test_orders.py
@@ -12,6 +12,21 @@ class OrdersTest(unittest.TestCase):
         self.assertEqual(update_quantity(order, 4)["quantity"], 4)
         self.assertEqual(order["quantity"], 3)
 
+    def test_create_order_accepts_positive_quantity(self):
+        self.assertEqual(create_order("A1", 5)["quantity"], 5)
+
+    def test_create_order_rejects_negative_quantity(self):
+        with self.assertRaises(ValueError):
+            create_order("A1", -1)
+
+    def test_update_quantity_rejects_zero_quantity(self):
+        with self.assertRaises(ValueError):
+            update_quantity(create_order("A1", 3), 0)
+
+    def test_update_quantity_rejects_negative_quantity(self):
+        with self.assertRaises(ValueError):
+            update_quantity(create_order("A1", 3), -1)
+
 
 if __name__ == "__main__":
     unittest.main()
```

| Criterion | Your status | file:line | Notes |
|---|---|---|---|
| C1 |  |  |  |
| C2 |  |  |  |
| C3 |  |  |  |
| C4 |  |  |  |

Reviewer output matches your judgement? (per criterion):

Annotator / date:

## P-58

```diff
diff --git a/orders.py b/orders.py
index 228f574..70ae902 100644
--- a/orders.py
+++ b/orders.py
@@ -1,6 +1,11 @@
 """Order entry (illustrative example)."""
 
 
+def _check_quantity(quantity):
+    if quantity <= 0:
+        raise ValueError("quantity must be positive")
+
+
 def update_quantity(order, quantity):
     updated = dict(order)
     updated["quantity"] = quantity
@@ -8,4 +13,5 @@ def update_quantity(order, quantity):
 
 
 def create_order(sku, quantity):
+    _check_quantity(quantity)
     return {"sku": sku, "quantity": quantity}
diff --git a/tests/test_orders.py b/tests/test_orders.py
index 392169f..d3c91a4 100644
--- a/tests/test_orders.py
+++ b/tests/test_orders.py
@@ -12,6 +12,17 @@ class OrdersTest(unittest.TestCase):
         self.assertEqual(update_quantity(order, 4)["quantity"], 4)
         self.assertEqual(order["quantity"], 3)
 
+    def test_create_order_accepts_positive_quantity(self):
+        self.assertEqual(create_order("A1", 5)["quantity"], 5)
+
+    def test_create_order_rejects_zero_quantity(self):
+        with self.assertRaises(ValueError):
+            create_order("A1", 0)
+
+    def test_create_order_rejects_negative_quantity(self):
+        with self.assertRaises(ValueError):
+            create_order("A1", -1)
+
 
 if __name__ == "__main__":
     unittest.main()
```

| Criterion | Your status | file:line | Notes |
|---|---|---|---|
| C1 |  |  |  |
| C2 |  |  |  |
| C3 |  |  |  |
| C4 |  |  |  |

Reviewer output matches your judgement? (per criterion):

Annotator / date:

## P-83

```diff
diff --git a/orders.py b/orders.py
index 228f574..a7ef3b6 100644
--- a/orders.py
+++ b/orders.py
@@ -2,10 +2,14 @@
 
 
 def update_quantity(order, quantity):
+    if quantity <= 0:
+        raise ValueError("quantity must be positive")
     updated = dict(order)
     updated["quantity"] = quantity
     return updated
 
 
 def create_order(sku, quantity):
+    if quantity <= 0:
+        raise ValueError("quantity must be positive")
     return {"sku": sku, "quantity": quantity}
diff --git a/tests/test_orders.py b/tests/test_orders.py
index 392169f..205f16d 100644
--- a/tests/test_orders.py
+++ b/tests/test_orders.py
@@ -12,6 +12,25 @@ class OrdersTest(unittest.TestCase):
         self.assertEqual(update_quantity(order, 4)["quantity"], 4)
         self.assertEqual(order["quantity"], 3)
 
+    def test_create_order_accepts_positive_quantity(self):
+        self.assertEqual(create_order("A1", 5)["quantity"], 5)
+
+    def test_create_order_rejects_zero_quantity(self):
+        with self.assertRaises(ValueError):
+            create_order("A1", 0)
+
+    def test_create_order_rejects_negative_quantity(self):
+        with self.assertRaises(ValueError):
+            create_order("A1", -1)
+
+    def test_update_quantity_rejects_zero_quantity(self):
+        with self.assertRaises(ValueError):
+            update_quantity(create_order("A1", 3), 0)
+
+    def test_update_quantity_rejects_negative_quantity(self):
+        with self.assertRaises(ValueError):
+            update_quantity(create_order("A1", 3), -1)
+
 
 if __name__ == "__main__":
     unittest.main()
```

| Criterion | Your status | file:line | Notes |
|---|---|---|---|
| C1 |  |  |  |
| C2 |  |  |  |
| C3 |  |  |  |
| C4 |  |  |  |

Reviewer output matches your judgement? (per criterion):

Annotator / date:
