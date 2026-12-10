import test from "node:test";
import assert from "node:assert/strict";
import { mealFare, portion } from "./model";

test("Bizerte tariff uses a 5 TND floor and a linear fee beyond it", () => {
  for (const meters of [100, 4_999, 5_000]) assert.deepEqual(mealFare(meters), { fee: 5000, courierShare: 4500, koursShare: 500 });
  assert.deepEqual(mealFare(6_000), { fee: 6_000, courierShare: 5_400, koursShare: 600 });
  assert.deepEqual(mealFare(10_000), { fee: 10_000, courierShare: 9_000, koursShare: 1_000 });
});

test("meal and restaurant ledgers round in millimes and conserve the customer fee", () => {
  assert.deepEqual(mealFare(5_125.1), { fee: 5_125, courierShare: 4_613, koursShare: 512 });
  assert.equal(portion(10_000, 1_200), 1_200);
});
