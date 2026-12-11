const toId = (value) => {
    if (value && typeof value === "object" && value._id) return String(value._id);
    return value == null ? "" : String(value);
};

const createTariffSnapshot = (wastes) => wastes.map((waste) => ({
    item: waste._id,
    price: Number(waste.price) || 0,
    title: waste.title || ""
}));

const priceWasteRows = (incomingRows, previousRows = [], tariffSnapshot = [], allowPreviousPrices = true) => {
    const previousByItem = new Map();
    for (const row of previousRows) {
        const key = toId(row.item);
        if (!previousByItem.has(key)) previousByItem.set(key, []);
        previousByItem.get(key).push(row);
    }

    const snapshotByItem = new Map(tariffSnapshot.map((entry) => [toId(entry.item), entry]));
    let total = 0;
    let hasUnknownPrice = false;

    const rows = incomingRows.map((row) => {
        const itemId = toId(row.item);
        const previous = previousByItem.get(itemId);
        const previousRow = previous && previous.length ? previous.shift() : null;
        const snapshot = snapshotByItem.get(itemId);
        const hasPreviousPrice = allowPreviousPrices && previousRow && previousRow.price !== null && previousRow.price !== undefined && Number.isFinite(Number(previousRow.price));
        const price = hasPreviousPrice
            ? Number(previousRow.price)
            : snapshot && snapshot.price !== null && snapshot.price !== undefined && Number.isFinite(Number(snapshot.price))
                ? Number(snapshot.price)
                : null;
        const count = Number(row.count || 0);

        if (price === null) hasUnknownPrice = true;
        else total += count * price;

        return {
            item: itemId,
            count,
            quantity: row.quantity == null ? null : Number(row.quantity),
            unit: typeof row.unit === "string" ? row.unit : "",
            price,
            title: (previousRow && previousRow.title) || (snapshot && snapshot.title) || row.title || ""
        };
    });

    return {
        rows,
        totalPrice: hasUnknownPrice ? null : Math.round(total),
        hasUnknownPrice
    };
};

module.exports = { createTariffSnapshot, priceWasteRows };
