const Order = require("../models/Order");
const ServiceOrder = require("../models/ServiceOrder");
const Shop = require("../models/Shop");
const User = require("../models/User");
const Waste = require("../models/Waste");
const City = require("../models/City");

const validGranularities = new Set(["day", "week", "month"]);
const validTimezones = new Set(Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone") : ["UTC", "Asia/Tehran"]);
const dateKey = (date, timezone) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
function parseRange(query) {
    const timezone = query.timezone || "Asia/Tehran";
    if (!validTimezones.has(timezone) && timezone !== "UTC") throw new Error("INVALID_TIMEZONE");
    const from = new Date(query.from), to = new Date(query.to);
    if (!query.from || !query.to || Number.isNaN(+from) || Number.isNaN(+to) || from >= to) throw new Error("INVALID_DATE_RANGE");
    const granularity = query.granularity || "day";
    if (!validGranularities.has(granularity)) throw new Error("INVALID_GRANULARITY");
    const range = { from: query.from, to: query.to, timezone, granularity };
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const perPage = Math.min(200, Math.max(1, parseInt(query.perPage, 10) || 50));
    const filters = { createdAt: { $gte: from, $lt: to } };
    if (query.status) filters.status = query.status;
    if (query.shopId) filters.shop = query.shopId;
    if (query.shopType) filters.shopType = query.shopType;
    return { range, page, perPage, filters, from, to };
}
function sendError(res, error) {
    const messages = { INVALID_TIMEZONE: "Invalid timezone", INVALID_DATE_RANGE: "from and to must be valid dates and from must precede to", INVALID_GRANULARITY: "granularity must be day, week, or month" };
    return res.status(400).json({ error: messages[error.message] || "Unable to generate report" });
}
function bucket(date, granularity, timezone) {
    const key = dateKey(date, timezone);
    if (granularity === "day") return key;
    const [y, m, d] = key.split("-").map(Number);
    const localDate = new Date(Date.UTC(y, m - 1, d));
    if (granularity === "month") return key.slice(0, 7);
    localDate.setUTCDate(localDate.getUTCDate() - ((localDate.getUTCDay() + 6) % 7));
    return localDate.toISOString().slice(0, 10);
}
const num = (v) => Number(v) || 0;
const wasteQuantity = (row) => row.quantity == null ? num(row.count) : num(row.quantity);
const shopNet = (o) => num(o.finalPrice) || Math.max(0, num(o.totalPrice) + num(o.deliveryFee) - num(o.discount));
const paid = (o) => ["paid", "completed"].includes(o.paymentStatus);
const cancelled = (o) => ["cancelled", "rejected"].includes(o.status);
function addSeries(docs, range, amountKey) {
    const map = new Map();
    for (const doc of docs) {
        const key = bucket(doc.createdAt, range.granularity, range.timezone);
        const row = map.get(key) || { bucket: key, orders: 0, amount: 0 };
        row.orders++;
        row.amount += amountKey(doc);
        map.set(key, row);
    }
    return [...map.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));
}
const amountSummary = (docs) => ({
    orders: docs.length, paidOrders: docs.filter(paid).length, cancelledOrders: docs.filter(cancelled).length,
    itemsSold: docs.reduce((s, o) => s + (o.orderedProducts || []).reduce((n, i) => n + num(i.quantity), 0), 0),
    grossAmount: docs.reduce((s, o) => s + (o.orderedProducts || []).reduce((n, i) => n + num(i.totalPrice), 0), 0),
    deliveryAmount: docs.reduce((s, o) => s + num(o.deliveryFee), 0), discountAmount: docs.reduce((s, o) => s + num(o.discount), 0),
    netAmount: docs.reduce((s, o) => s + shopNet(o), 0), currency: "IRR"
});

exports.summary = async (req, res) => {
    try {
        const q = parseRange(req.query);
        const serviceFilter = { ...q.filters, ...(req.query.shopType ? { serviceType: req.query.shopType } : {}) };
        const [wasteOrders, shopOrders, newUsers, shopsCreated] = await Promise.all([
            Order.find(q.filters).populate("wastes.item", "title").lean(),
            ServiceOrder.find(serviceFilter).lean(),
            User.countDocuments({ createdAt: q.filters.createdAt }),
            Shop.countDocuments({ createdAt: q.filters.createdAt, ...(req.query.shopType ? { shopType: req.query.shopType } : {}), ...(req.query.shopId ? { _id: req.query.shopId } : {}) })
        ]);
        const totalWasteQuantity = wasteOrders.reduce((s, o) => s + (o.wastes || []).reduce((n, w) => n + wasteQuantity(w), 0), 0);
        const wSummary = { orders: wasteOrders.length, completedOrders: wasteOrders.filter(o => o.status === "collected").length, cancelledOrders: wasteOrders.filter(o => o.status === "cancelled").length, collectedQuantity: totalWasteQuantity, quantityUnit: "mixed" };
        const seriesMap = new Map();
        for (const o of wasteOrders) { const k = bucket(o.createdAt, q.range.granularity, q.range.timezone); const x = seriesMap.get(k) || { bucket: k, wasteOrders: 0, wasteQuantity: 0, shopOrders: 0, shopNetAmount: 0 }; x.wasteOrders++; x.wasteQuantity += (o.wastes || []).reduce((n,w)=>n+wasteQuantity(w),0); seriesMap.set(k,x); }
        for (const o of shopOrders) { const k = bucket(o.createdAt, q.range.granularity, q.range.timezone); const x = seriesMap.get(k) || { bucket:k,wasteOrders:0,wasteQuantity:0,shopOrders:0,shopNetAmount:0 }; x.shopOrders++; x.shopNetAmount += shopNet(o); seriesMap.set(k,x); }
        return res.json({ range:q.range, summary:{ waste:wSummary, shops:amountSummary(shopOrders), users:{new:newUsers}, shopsCreated }, series:[...seriesMap.values()].sort((a,b)=>a.bucket.localeCompare(b.bucket)), updatedAt:new Date().toISOString() });
    } catch (e) { return sendError(res,e); }
};

exports.waste = async (req, res) => {
    try {
        const q=parseRange(req.query), filter={...q.filters};
        if (req.query.cityId) { const addresses=await require("../models/UserAdress").find({"Address.city":req.query.cityId}).distinct("_id"); filter.address={$in:addresses}; }
        const [docs,total]=await Promise.all([Order.find(filter).sort({createdAt:-1}).skip((q.page-1)*q.perPage).limit(q.perPage).populate("wastes.item","title").populate({path:"address",populate:{path:"Address.city",select:"name"}}).lean(),Order.countDocuments(filter)]);
        const all=await Order.find(filter).select("status wastes createdAt address").populate("wastes.item","title").populate({path:"address",populate:{path:"Address.city",select:"name"}}).lean();
        const statusMap={}, wasteMap={}, cityMap={};
        for(const o of all){ statusMap[o.status]=(statusMap[o.status]||0)+1; const city=o.address?.Address?.city; const cityId=city?._id?.toString()||"unknown", title=city?.name?.fa||city?.name?.en||"??????"; cityMap[cityId] ||= {cityId,title,orders:0}; cityMap[cityId].orders++; for(const w of o.wastes||[]){const id=w.item?._id?.toString()||"unknown", unit=w.unit||""; const key=`${id}:${unit}`; wasteMap[key] ||= {wasteId:id,title:w.title||w.item?.title||"",quantity:0,unit}; wasteMap[key].quantity+=wasteQuantity(w);}}
        const sum={orders:all.length,completedOrders:all.filter(o=>o.status==="collected").length,cancelledOrders:all.filter(o=>o.status==="cancelled").length,collectedQuantity:all.reduce((s,o)=>s+(o.wastes||[]).reduce((n,w)=>n+wasteQuantity(w),0),0),quantityUnit:"mixed"};
        const ser=addSeries(all,q.range,o=>(o.wastes||[]).reduce((n,w)=>n+wasteQuantity(w),0)).map(x=>({bucket:x.bucket,orders:x.orders,quantity:x.amount}));
        return res.json({range:q.range,summary:sum,series:ser,breakdowns:{statuses:Object.entries(statusMap).map(([key,count])=>({key,count})),wastes:Object.values(wasteMap),cities:Object.values(cityMap)},data:docs.map(o=>({orderId:o.orderId,createdAt:o.createdAt,status:o.status,city:o.address?.Address?.city?.name?.fa||o.address?.Address?.city?.name?.en||"",items:(o.wastes||[]).map(w=>({title:w.title||w.item?.title||"",quantity:wasteQuantity(w),unit:w.unit||""}))})),pagination:{page:q.page,perPage:q.perPage,total}});
    } catch(e){return sendError(res,e);}
};

exports.shops = async (req,res) => {
    try {
        const q=parseRange(req.query), filter={...q.filters};
        if(req.query.cityId){const shops=await Shop.find({city:req.query.cityId}).distinct("_id");filter.shop={$in:shops};}
        const [docs,total]=await Promise.all([ServiceOrder.find(filter).sort({createdAt:-1}).skip((q.page-1)*q.perPage).limit(q.perPage).populate("shop","name shopType").lean(),ServiceOrder.countDocuments(filter)]);
        const all=await ServiceOrder.find(filter).select("createdAt status shop shopName shopType orderedProducts totalPrice finalPrice deliveryFee discount paymentStatus paymentMethod").populate("shop","name shopType").lean();
        const statuses={},shops={},payments={}; for(const o of all){statuses[o.status]=(statuses[o.status]||0)+1;const id=o.shop?._id?.toString()||o.shop?.toString()||"unknown";shops[id] ||= {shopId:id,shopName:o.shop?.name||o.shopName||"",shopType:o.shop?.shopType||o.shopType||"",orders:0,netAmount:0};shops[id].orders++;shops[id].netAmount+=shopNet(o);const p=o.paymentMethod||"unknown";payments[p] ||= {key:p,count:0,amount:0};payments[p].count++;if(paid(o))payments[p].amount+=shopNet(o);}
        const series=addSeries(all,q.range,shopNet).map(x=>({bucket:x.bucket,orders:x.orders,netAmount:x.amount}));
        return res.json({range:q.range,summary:amountSummary(all),series,breakdowns:{statuses:Object.entries(statuses).map(([key,count])=>({key,count})),shops:Object.values(shops),paymentMethods:Object.values(payments)},data:docs.map(o=>({orderId:o.orderId,createdAt:o.createdAt,status:o.status,shopId:o.shop?._id?.toString()||o.shop?.toString()||"",shopName:o.shop?.name||o.shopName||"",shopType:o.shop?.shopType||o.shopType||"",itemsCount:(o.orderedProducts||[]).reduce((s,i)=>s+num(i.quantity),0),itemsAmount:(o.orderedProducts||[]).reduce((s,i)=>s+num(i.totalPrice),0),deliveryAmount:num(o.deliveryFee),discountAmount:num(o.discount),netAmount:shopNet(o),currency:"IRR",paymentStatus:o.paymentStatus})),pagination:{page:q.page,perPage:q.perPage,total}});
    }catch(e){return sendError(res,e);}
};
