const mongoose = require("mongoose");
const erorrs = require("../Erorrs.js");
const ObjectModel = require("../models/Order"); // مدل TimeSlot
const collection = require("../Utils/Collections");
const UserModel = require("../models/User");
const WasteModel = require("../models/Waste")
const Address = require("../models/UserAdress");
const TimeSlot = require("../models/TimeSlot");
const smsController = require("../Utils/SmSController");
const { createTariffSnapshot, priceWasteRows } = require("../Utils/OrderPricing");

const CreateOrder = async (req, res, next) => {
        try {
            // 1️⃣ چک کردن یوزر
            const user = await UserModel.findById(req.user.id);
            if (!user) return res.status(400).json({error: erorrs.userFound_404});

            // 2️⃣ چک کردن آدرس
            const addrs = await Address.findById(req.body.address);
            if (!addrs) return res.status(400).json({error: erorrs.AddressIsWrong});

            // 3️⃣ پیدا کردن تایم‌اسلات و اسلات خاص
            const timeSlot = await TimeSlot.findOne(
                {"slots._id": req.body.slot, "slots.remaining": {$gt: 0}},
                {"slots.$": 1} // فقط همون اسلات
            );

            if (!timeSlot || timeSlot.slots.length === 0) {
                return res.status(400).json({error: "این بازه معتبر نیست یا ظرفیت پر شده است"});
            }

            // 4️⃣ تعرفه‌ها را پیش از ثبت سفارش snapshot می‌کنیم.
            const tariffRecords = await WasteModel.find({ active: true }).select("_id price title").lean();

            // 5️⃣ کم کردن ظرفیت از اسلات انتخاب‌شده
            const capacityUpdate = await TimeSlot.updateOne(
                {"slots._id": req.body.slot, "slots.remaining": {$gt: 0}},
                {$inc: {"slots.$.remaining": -1}}
            );
            if (!capacityUpdate.modifiedCount) {
                return res.status(400).json({error: "این بازه معتبر نیست یا ظرفیت پر شده است"});
            }

            // 6️⃣ ساخت سفارش با نگه‌داری هر دو ID و تعرفه‌های زمان ثبت
            const requestObj = {
                address: req.body.address,
                timeSlot: timeSlot._id, // شناسه روز
                slot: req.body.slot,    // شناسه بازه ساعتی
                user: req.user.id,
                tariffSnapshot: createTariffSnapshot(tariffRecords),
                tariffSnapshotAt: new Date()
            };

            const newOrder = await new ObjectModel(requestObj).save();

            //RegisterOrderforUser
            smsController.sendCreateOrderForUser(user.username, newOrder.orderId).then((data) => {
                console.log('SMS sent successfully: sendCreateOrderForUser', data);
            }).catch((error) => {
                console.error('Failed to send SMS: sendCreateOrderForUser', error.message);
            });

            /// RecciveOrderForDriver
            smsController.RecciveOrderForDriver( newOrder.orderId).then((data) => {
                console.log('SMS sent successfully: RecciveOrderForDriver', data);
            }).catch((error) => {
                console.error('Failed to send SMS: RecciveOrderForDriver', error.message);
            });


            //RegisterOrderForAdmin
            smsController.RecciveOrderForAdmin( newOrder.orderId).then((data) => {
                console.log('SMS sent successfully: RecciveOrderForAdmin', data);
            }).catch((error) => {
                console.error('Failed to send SMS: RecciveOrderForAdmin', error.message);
            });




            // 6️⃣ برگرداندن سفارش با populate
            const resultObj = await ObjectModel.findById(newOrder._id)
                .populate("user")
                .populate("address")
                .populate("timeSlot");

            res.status(200).json(resultObj);

        } catch (error) {
            if (error.code === 11000) {
                res.status(422).json({error: erorrs.repetitive_422});
            } else {
                res.status(400).json({error: error.message});
            }
        }
};



const UpdateOrder = async (req, res, next) => {
    try {
        const updateData = { ...req.body };
        // Prices and tariff snapshots are server-owned; never accept them from the client.
        delete updateData.totalPrice;
        delete updateData.tariffSnapshot;
        delete updateData.tariffSnapshotAt;

        const order = await ObjectModel.findById(req.params.id);
        if (!order) return res.status(404).json({ error: erorrs.notFound_404 });

        if (updateData.wastes && Array.isArray(updateData.wastes)) {
            for (const row of updateData.wastes) {
                const count = Number(row.count || 0);
                if (!row.item || !Number.isFinite(count) || count < 0) {
                    return res.status(400).json({ error: "هر ردیف باید پسماند معتبر و وزن غیرمنفی داشته باشد" });
                }
            }
            const priced = priceWasteRows(updateData.wastes, order.wastes, order.tariffSnapshot, Boolean(order.tariffSnapshotAt));
            updateData.wastes = priced.rows;
            // Legacy orders with no reliable tariff retain their recorded total.
            if (priced.totalPrice !== null) updateData.totalPrice = priced.totalPrice;
        } else if (Object.prototype.hasOwnProperty.call(updateData, "wastes")) {
            return res.status(400).json({ error: "لیست پسماندها نامعتبر است" });
        }

        const updatedOrder = await ObjectModel.findByIdAndUpdate(
            req.params.id,
            updateData,
            { new: true, runValidators: true }
        );
        if (!updatedOrder)
            return res.status(200).json({ error: erorrs.notFound_404 });

        if (order.status === "collected" && updateData.wastes && updateData.totalPrice !== undefined) {
            const user = await UserModel.findById(order.user);
            if (user) {
                user.finance = Number(user.finance || 0) + updatedOrder.totalPrice - Number(order.totalPrice || 0);
                await user.save();
            }
        }

        const resultObj = await ObjectModel.findById(updatedOrder._id)
            .populate("user")
            .populate("address")
            .populate("timeSlot")
            .populate("wastes.item");

        res.status(200).json(resultObj);
    } catch (error) {
        if (error.code === 11000) {
            res.status(422).json({ error: erorrs.repetitive_422 });
        } else {
            res.status(400).json({ error: error.message });
        }
    }
};


const CancelOrder = async (req, res, next) => {
    try {
        const updatedOrder = await ObjectModel.findByIdAndUpdate(
            req.params.id,
            {
                status: "cancelled",
                desc: req.body.desc,
                recciveTime : new Date()
            },
            { new: true }
        );

        if (!updatedOrder) {
            return res.status(404).json({ error: erorrs.notFound_404 });
        }

        const resultObj = await ObjectModel.findById(updatedOrder._id)
            .populate("user")
            .populate("address")
            .populate("timeSlot")
            .populate("wastes.item");

        res.status(200).json(resultObj);

    } catch (error) {
        if (error.code === 11000) {
            res.status(422).json({ error: erorrs.repetitive_422 });
        } else {
            res.status(400).json({ error: error.message });
        }
    }
};

const ReceiveOrder = async (req, res) => {
    try {
        const orderId = req.params.id;
        const { wastes, desc } = req.body;

        if (!Array.isArray(wastes)) {
            return res.status(400).json({ error: "لیست پسماندها نامعتبر است" });
        }

        const order = await ObjectModel.findById(orderId);
        if (!order)
            return res.status(404).json({ error: erorrs.OrderNotExist });

        const user = await UserModel.findById(order.user);
        if (!user)
            return res.status(400).json({ error: erorrs.userFound_404 });

        const wasCollectedBefore = order.status === "collected";
        for (const row of wastes) {
            const count = Number(row.count || 0);
            if (!row.item || !Number.isFinite(count) || count < 0) {
                return res.status(400).json({ error: "هر ردیف باید پسماند معتبر و وزن غیرمنفی داشته باشد" });
            }
        }

        const oldTotalPrice = Number(order.totalPrice || 0);
        const priced = priceWasteRows(wastes, order.wastes, order.tariffSnapshot, Boolean(order.tariffSnapshotAt));
        order.wastes = priced.rows;
        order.desc = desc;
        if (priced.totalPrice !== null) order.totalPrice = priced.totalPrice;

        // Keep the stored total for legacy orders whose historical tariff cannot be recovered.
        const walletAdjustment = wasCollectedBefore
            ? order.totalPrice - oldTotalPrice
            : order.totalPrice;
        user.finance = Number(user.finance || 0) + walletAdjustment;
        if (!wasCollectedBefore) user.score = Number(user.score || 0) + 5;

        // وضعیت و زمان دریافت
        order.status = "collected";
        order.receiveTime = new Date();

        await user.save();
        await order.save();

        const updatedOrder = await ObjectModel.findById(orderId)
            .populate("user")
            .populate("address")
            .populate("timeSlot")
            .populate("wastes.item");


        const amountText = Intl.NumberFormat('fa-IR', {
            maximumFractionDigits: 0
        }).format(Math.abs(walletAdjustment)) + " هزار تومان";

        // ارسال SMS فقط بعد از موفقیت
        if (walletAdjustment > 0) {
            smsController
                .ChargeWalletForUser(user.username, amountText)
                .then((data) => {
                    console.log('SMS sent successfully: ChargeWalletForUser', data);
                })
                .catch((error) => {
                    console.error('Failed to send SMS: ChargeWalletForUser', error.message);
                });
        }

        res.status(200).json(updatedOrder);

    } catch (error) {
        console.error(error);
        res.status(400).json({ error: error.message });
    }
};

const GetOrders = async (req, res, next) => {
    try {
        let filter = {};
        if (req.query.status) filter.status = req.query.status;
        if (req.query.user) filter.user = req.query.user;

        let page = parseInt(req.query.page) || 1;
        let perpage = parseInt(req.query.perpage) || 10;

        // 1️⃣ گرفتن سفارش‌ها
        const result = await ObjectModel.find(filter)
            .populate("user")
            .populate("address")
            .populate("timeSlot")
            .populate("wastes.item")
            .sort({ createdAt: -1 })
            .skip((page - 1) * perpage)
            .limit(perpage);

        // 2️⃣ اضافه کردن selectedSlot به هر سفارش
        const enriched = result.map(order => {
            const selectedSlot = order.timeSlot?.slots.id(order.slot) || null;
            return {
                ...order.toObject(),
                selectedSlot
            };
        });

        // 3️⃣ شمارش کل داده‌ها برای صفحه‌بندی
        const count = await ObjectModel.countDocuments(filter);

        // 4️⃣ فیلتر فقط user.activeAddress اگر لازم است
        const filtered = enriched.filter(order => order.user && order.user.activeAddress);

        res.status(200).json({
            CountOfPage: Math.ceil(count / perpage),
            CountOfData: filtered.length,
            data: filtered
        });
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};


const GetOrdersBySortTime = async (req, res) => {
    try {
        let filter = {};
        if (req.query.status) filter.status = req.query.status;
        if (req.query.user) filter.user = new mongoose.Types.ObjectId(req.query.user);

        let page = parseInt(req.query.page) || 1;
        let perpage = parseInt(req.query.perpage) || 10;

        if  (req.query.status != "pending" )
        {
            const result = await ObjectModel.find(filter)
                .populate("user")
                .populate("address")
                .populate("timeSlot")
                .populate("wastes.item")
                .sort({ createdAt: -1 })
                .skip((page - 1) * perpage)
                .limit(perpage);

            // 2️⃣ اضافه کردن selectedSlot به هر سفارش
            const enriched = result.map(order => {
                const selectedSlot = order.timeSlot?.slots.id(order.slot) || null;
                return {
                    ...order.toObject(),
                    selectedSlot
                };
            });

            // 3️⃣ شمارش کل داده‌ها برای صفحه‌بندی
            const count = await ObjectModel.countDocuments(filter);

            // 4️⃣ فیلتر فقط user.activeAddress اگر لازم است
            const filtered = enriched.filter(order => order.user && order.user.activeAddress);

            res.status(200).json({
                CountOfPage: Math.ceil(count / perpage),
                CountOfData: filtered.length,
                data: filtered
            });
        }
        else {
            const data = await ObjectModel.aggregate([
                {$match: filter},

                // join timeSlot
                {
                    $lookup: {
                        from: "timeslots",
                        localField: "timeSlot",
                        foreignField: "_id",
                        as: "timeSlot"
                    }
                },
                {$unwind: "$timeSlot"},

                // 🔥 سورت بر اساس روز
                {$sort: {"timeSlot.day": 1}},

                // pagination
                {$skip: (page - 1) * perpage},
                {$limit: perpage},

                // join user
                {
                    $lookup: {
                        from: "users",
                        localField: "user",
                        foreignField: "_id",
                        as: "user"
                    }
                },
                {$unwind: "$user"},

                // join address
                {
                    $lookup: {
                        from: "addresses",
                        localField: "address",
                        foreignField: "_id",
                        as: "address"
                    }
                },
                {$unwind: "$address"},
            ]);

            // اضافه کردن selectedSlot
            const enriched = data.map(order => {
                const selectedSlot =
                    order.timeSlot?.slots?.find(s => s._id.toString() === order.slot.toString()) || null;
                const wastes = !order.tariffSnapshotAt && Array.isArray(order.wastes)
                    ? order.wastes.map((waste) => ({ ...waste, price: null }))
                    : order.wastes;
                return {...order, wastes, selectedSlot};
            });

            const count = await ObjectModel.countDocuments(filter);

            res.status(200).json({
                CountOfPage: Math.ceil(count / perpage),
                CountOfData: enriched.length,
                data: enriched
            });
        }
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};


const GetOrdersMe = async (req, res, next) => {
    try {
        let filter = {user : req.user.id};
        if (req.query.status) filter.status = req.query.status;
        let page = parseInt(req.query.page) || 1;
        let perpage = parseInt(req.query.perpage) || 10;

        console.log(req.user.id);

        // 1️⃣ گرفتن سفارش‌ها
        const result = await ObjectModel.find(filter)
            .populate("address")
            .populate("timeSlot")
            .populate("wastes.item")
            .sort({ createdAt: -1 })
            .skip((page - 1) * perpage)
            .limit(perpage);

        // 2️⃣ اضافه کردن selectedSlot به هر سفارش
        const enriched = result.map(order => {
            let selectedSlot = null;
            if (order.timeSlot && Array.isArray(order.timeSlot.slots)) {
                if (typeof order.timeSlot.slots.id === "function") {
                    selectedSlot = order.timeSlot.slots.id(order.slot);
                } else {
                    selectedSlot = order.timeSlot.slots.find(s => s._id?.toString() === order.slot?.toString()) || null;
                }
            }

            return {
                ...order.toObject(),
                selectedSlot
            };
        });

        // 3️⃣ شمارش کل داده‌ها برای صفحه‌بندی
        const count = await ObjectModel.countDocuments(filter);

        const cleaned = enriched.map(order => {
            const obj = order.toObject ? order.toObject() : { ...order };
            if (obj.timeSlot) {
                delete obj.timeSlot.slots;
            }
            return obj;
        });

        const totalPages = Math.ceil(count / perpage);

        res.status(200).json({
            CountOfPage: totalPages,
            totalPages: totalPages,
            pages: totalPages,
            CountOfData: count,
            total: count,
            currentPage: page,
            page: page,
            orders: cleaned,
            data: cleaned
        });
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};


const GetOrderById = async (req, res, next) => {
    try {
        const order = await ObjectModel.findById(req.query.id)
            .populate("user")
            .populate("address")
            .populate("timeSlot")
            .populate("wastes.item")

        if (!order) return res.status(404).json({ error: erorrs.notFound_404 });

        // پیدا کردن اسلات انتخاب‌شده
        const selectedSlot = order.timeSlot?.slots.id(order.slot) || null;

        res.status(200).json({
            ...order.toObject(),
            selectedSlot
        });

    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};


const DeleteOrderFromDb = async (req, res, next) => {
    try {
        const deleted = await ObjectModel.findByIdAndDelete(req.params.id);
        if (!deleted) return res.status(200).json({ error: erorrs.notFound_404 });

        res.status(200).json({ message: "سفارش باموفقیت حذف شد" });
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
};

const DeleteOrder = async (req, res, next) => {
    try {
        const result = await ObjectModel.findOneAndUpdate(
            {_id : req.params.id} ,
            { $set : {active : false}},
            {new : true}
        );
        res.status(200).json(result);
    } catch (error) {
        res.status(400).json({error: error.message});
    }
};


module.exports = {
    CreateOrder,
    UpdateOrder,
    GetOrders,
    GetOrderById,
    DeleteOrder,
    DeleteOrderFromDb,
    ReceiveOrder,
    GetOrdersMe,
    CancelOrder,
    GetOrdersBySortTime
};

