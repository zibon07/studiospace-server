import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { betterAuth } from "better-auth";
import { toNodeHandler } from "better-auth/node";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { MongoClient, ObjectId, type Sort } from "mongodb";

const app = express();
const client = new MongoClient(process.env.MONGODB_URI!);
const db = client.db("studiospace");

export const auth = betterAuth({
    database: mongodbAdapter(db, { client }),
    baseURL: process.env.BETTER_AUTH_URL,
    secret: process.env.BETTER_AUTH_SECRET,
    trustedOrigins: [process.env.CLIENT_URL!],
    emailAndPassword: { enabled: true, minPasswordLength: 6, autoSignIn: false },
    socialProviders: {
        google: {
            clientId: process.env.GOOGLE_CLIENT_ID!,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
        },
    },
});

app.use(cors({ origin: process.env.CLIENT_URL, credentials: true }));

// Must come BEFORE express.json()
app.all("/api/auth/*splat", toNodeHandler(auth));

app.use(express.json());
app.use(cookieParser());

app.get("/", (_req, res) => res.send("StudioSpace API running"));

async function run() {
    await client.connect();
    const studios = db.collection("studios");
    const bookings = db.collection("bookings");

    const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    // LIST: filters, search, sort, limit
    app.get("/api/studios", async (req, res) => {
        const { category, search, sort, limit } = req.query;
        const filter: Record<string, unknown> = {};

        if (typeof category === "string" && category) filter.category = category;
        if (typeof search === "string" && search.trim()) {
            const regex = { $regex: escapeRegex(search.trim()), $options: "i" };
            filter.$or = [{ title: regex }, { location: regex }];
        }

        const newestSort: Sort = { createdAt: -1 };
        const sortMap: Record<string, Sort> = {
            newest: newestSort,
            "price-low": { hourlyRate: 1 },
            "price-high": { hourlyRate: -1 },
            rating: { rating: -1 },
        };
        const sortBy = sortMap[typeof sort === "string" ? sort : "newest"] ?? newestSort;
        let cursor = studios.find(filter).sort(sortBy);
        const n = Number(limit);
        if (n > 0) cursor = cursor.limit(n);

        res.send(await cursor.toArray());
    });

    // MY LISTINGS (JWT will replace the email query later)
    app.get("/api/my-studios", async (req, res) => {
        const email = req.query.email;
        if (typeof email !== "string" || !email) {
            return res.status(400).send({ message: "Email is required" });
        }
        res.send(await studios.find({ ownerEmail: email }).sort({ createdAt: -1 }).toArray());
    });

    // GET ONE
    app.get("/api/studios/:id", async (req, res) => {
        const { id } = req.params;
        if (!ObjectId.isValid(id)) {
            return res.status(400).send({ message: "Invalid studio id" });
        }
        const studio = await studios.findOne({ _id: new ObjectId(id) });
        if (!studio) return res.status(404).send({ message: "Studio not found" });
        res.send(studio);
    });

    // CREATE
    app.post("/api/studios", async (req, res) => {
        const b = req.body;
        if (!b.title || !b.category || !b.location || !b.image || !b.overview || !b.ownerEmail) {
            return res.status(400).send({ message: "Please fill in all required fields" });
        }
        if (!(Number(b.hourlyRate) > 0) || !(Number(b.maxCapacity) > 0)) {
            return res.status(400).send({ message: "Hourly rate and capacity must be greater than 0" });
        }

        const studio = {
            title: b.title,
            category: b.category,
            hourlyRate: Number(b.hourlyRate),
            securityDeposit: Number(b.securityDeposit) || 0,
            maxCapacity: Number(b.maxCapacity),
            location: b.location,
            image: b.image,
            amenities: Array.isArray(b.amenities) ? b.amenities : [],
            overview: b.overview,
            ownerName: b.ownerName,
            ownerEmail: b.ownerEmail,
            rating: 0,
            reviews: [],
            createdAt: new Date(),
        };
        const result = await studios.insertOne(studio);
        res.status(201).send({ message: "Studio added", insertedId: result.insertedId });
    });

    // UPDATE
    app.put("/api/studios/:id", async (req, res) => {
        const { id } = req.params;
        if (!ObjectId.isValid(id)) {
            return res.status(400).send({ message: "Invalid studio id" });
        }
        const b = req.body;
        const update = {
            title: b.title,
            category: b.category,
            hourlyRate: Number(b.hourlyRate),
            securityDeposit: Number(b.securityDeposit) || 0,
            maxCapacity: Number(b.maxCapacity),
            location: b.location,
            image: b.image,
            amenities: Array.isArray(b.amenities) ? b.amenities : [],
            overview: b.overview,
            updatedAt: new Date(),
        };
        const result = await studios.updateOne({ _id: new ObjectId(id) }, { $set: update });
        if (result.matchedCount === 0) {
            return res.status(404).send({ message: "Studio not found" });
        }
        res.send({ message: "Studio updated" });
    });

    // DELETE
    app.delete("/api/studios/:id", async (req, res) => {
        const { id } = req.params;
        if (!ObjectId.isValid(id)) {
            return res.status(400).send({ message: "Invalid studio id" });
        }
        const result = await studios.deleteOne({ _id: new ObjectId(id) });
        if (result.deletedCount === 0) {
            return res.status(404).send({ message: "Studio not found" });
        }
        res.send({ message: "Studio deleted" });
    });

    // Fallback error handler (keeps the server from leaking stack traces)
    app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        console.error(err);
        res.status(500).send({ message: "Server error" });
    });

    console.log("MongoDB connected");
}
run().catch(console.error);

app.listen(process.env.PORT || 5000, () => {
    console.log(`Server running on port ${process.env.PORT || 5000}`);
});