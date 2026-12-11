const mongoose = require("mongoose");
const schema = mongoose.Schema;
const autoIncrement = require('mongoose-sequence')(mongoose); // Add this line to import the plugin

const OrderSchema = new mongoose.Schema(
    {
        orderId : {type : Number , required : false , default : 0},
        wastes : [{
                item: {type: schema.Types.ObjectId, ref: 'Waste'},
                count: {type:  Number, default: 0},
                quantity: {type: Number, default: null},
                unit: {type: String, default: ''},
            price: {type: Number, default: null},   // null means the historical unit price is unknown
                title: {type: String, default: ''}        // نام پسماند لحظه ثبت سفارش (snapshot)
        }],
        tariffSnapshot: [{
            item: {type: schema.Types.ObjectId, ref: 'Waste', required: true},
            price: {type: Number, required: true},
            title: {type: String, default: ''}
        }],
        tariffSnapshotAt: {type: Date, default: null},
        address : {type : schema.Types.ObjectId , ref : "Address"},
        user : {type : schema.Types.ObjectId , ref : "User"},
        totalPrice : {type : Number , default :0},
        timeSlot: { type: schema.Types.ObjectId, ref: "TimeSlot", required: true },
        slot: { type: schema.Types.ObjectId, ref: "SlotSchema", required: true },
        active: { type: Boolean, default: true },    // فعال/غیرفعال
        status : {
                    type: String,
                    enum: ["pending", "collected", "cancelled"],
                    default: "pending",
            },
        recciveTime : {type : Date , required : false},
        desc : {type : String , default:''}
    },
    {
        timestamps: true,
        toJSON: { transform: hideUntrustedLegacyPrices },
        toObject: { transform: hideUntrustedLegacyPrices }
    },
);

function hideUntrustedLegacyPrices(doc, ret) {
    if (!ret.tariffSnapshotAt && Array.isArray(ret.wastes)) {
        ret.wastes = ret.wastes.map((waste) => ({ ...waste, price: null }));
    }
    return ret;
}

OrderSchema.plugin(autoIncrement, { inc_field: 'orderId' });
OrderSchema.index({ createdAt: 1, status: 1 });
OrderSchema.index({ address: 1, createdAt: 1 });
module.exports = mongoose.model("Order", OrderSchema);
