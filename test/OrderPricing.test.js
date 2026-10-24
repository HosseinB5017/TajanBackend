const test = require("node:test");
const assert = require("node:assert/strict");
const { createTariffSnapshot, priceWasteRows } = require("../Utils/OrderPricing");

const wasteId = "64b000000000000000000001";

test("an order keeps its creation tariff after the current tariff changes", () => {
    const tariffAtOrderCreation = createTariffSnapshot([
        { _id: wasteId, price: 100, title: "کاغذ" }
    ]);
    const delivered = priceWasteRows(
        [{ item: wasteId, count: 3, price: 999999 }],
        [],
        tariffAtOrderCreation
    );

    assert.deepEqual(delivered.rows, [{ item: wasteId, count: 3, price: 100, title: "کاغذ" }]);
    assert.equal(delivered.totalPrice, 300);

    const changedCurrentTariff = createTariffSnapshot([
        { _id: wasteId, price: 250, title: "کاغذ جدید" }
    ]);
    const edited = priceWasteRows(
        [{ item: wasteId, count: 4, price: 1 }],
        delivered.rows,
        changedCurrentTariff
    );

    assert.equal(edited.rows[0].price, 100);
    assert.equal(edited.rows[0].count, 4);
    assert.equal(edited.totalPrice, 400);
});

test("new orders use their own tariff snapshot", () => {
    const tariffB = createTariffSnapshot([{ _id: wasteId, price: 250, title: "کاغذ" }]);
    const delivered = priceWasteRows([{ item: wasteId, count: 2 }], [], tariffB);

    assert.equal(delivered.rows[0].price, 250);
    assert.equal(delivered.totalPrice, 500);
});

test("missing historical tariffs remain unknown instead of using a current price", () => {
    const result = priceWasteRows(
        [{ item: wasteId, count: 2, price: 500 }],
        [],
        []
    );

    assert.equal(result.rows[0].price, null);
    assert.equal(result.totalPrice, null);
    assert.equal(result.hasUnknownPrice, true);
});

test("legacy row prices are not treated as authoritative without an order snapshot", () => {
    const result = priceWasteRows(
        [{ item: wasteId, count: 5, price: 900 }],
        [{ item: wasteId, count: 4, price: 700, title: "کاغذ" }],
        [],
        false
    );

    assert.equal(result.rows[0].price, null);
    assert.equal(result.hasUnknownPrice, true);
    assert.equal(result.totalPrice, null);
});
