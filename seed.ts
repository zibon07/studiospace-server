import "dotenv/config";
import { MongoClient } from "mongodb";

// Put YOUR account details here so two studios show up in My Listings
const MY_NAME = "demo user";
const MY_EMAIL = "demo-user@example.com";

const img = (seed: string) => `https://picsum.photos/seed/${seed}/1200/800`;
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000);

const reviewPool = [
    { name: "Ayesha Karim", rating: 5, comment: "Perfect space for our shoot. The host was helpful and everything was ready on arrival." },
    { name: "Rafi Ahmed", rating: 4, comment: "Great equipment and a clean, comfortable room. Would book again." },
    { name: "Nusrat Jahan", rating: 5, comment: "Exactly as described. Easy booking and a smooth session." },
    { name: "Tanvir Hasan", rating: 4, comment: "Good value for the price. Lighting could be a little brighter, but the result was great." },
];
const reviews = (n: number) =>
    reviewPool.slice(0, n).map((r, i) => ({ ...r, createdAt: daysAgo(10 + i * 7) }));

const data = [
    { title: "Sunrise Photo Loft", category: "Photo Studio", hourlyRate: 45, securityDeposit: 100, maxCapacity: 8, location: "Rajshahi, Bangladesh", seed: "sunrise-loft", amenities: ["Cyc Wall", "Natural Light", "Wi-Fi", "Backdrops"], overview: "A bright open loft with a white cyc wall and large north-facing windows. Ideal for portraits, product shoots and fashion lookbooks.", rating: 4.8, mine: true, age: 2, rv: 3 },
    { title: "Monochrome Cyc Studio", category: "Photo Studio", hourlyRate: 60, securityDeposit: 150, maxCapacity: 12, location: "Gulshan, Dhaka", seed: "mono-cyc", amenities: ["Cyc Wall", "Lighting Kit", "Air Conditioning", "Changing Room", "Wi-Fi"], overview: "A fully equipped photo studio with a large infinity cyc, strobe lighting and a private changing room. Perfect for commercial and e-commerce work.", rating: 4.9, age: 5, rv: 4 },
    { title: "Golden Hour Garden Studio", category: "Photo Studio", hourlyRate: 38, securityDeposit: 80, maxCapacity: 6, location: "Zindabazar, Sylhet", seed: "garden-studio", amenities: ["Natural Light", "Backdrops", "Parking", "Restroom"], overview: "A glass-roofed garden studio that glows in the afternoon. Great for lifestyle, wedding and maternity photography.", rating: 4.6, age: 9, rv: 2 },
    { title: "Cinema One Sound Stage", category: "Film Stage", hourlyRate: 90, securityDeposit: 300, maxCapacity: 40, location: "Tejgaon, Dhaka", seed: "cinema-stage", amenities: ["Green Screen", "Lighting Kit", "Soundproofing", "Air Conditioning", "Parking", "Changing Room"], overview: "A 2,000 sq ft soundproofed stage with a lighting grid, green screen and green room. Built for short films, music videos and commercials.", rating: 4.9, age: 3, rv: 4 },
    { title: "Greenroom Film Stage", category: "Film Stage", hourlyRate: 75, securityDeposit: 250, maxCapacity: 25, location: "Agrabad, Chattogram", seed: "greenroom-stage", amenities: ["Green Screen", "Lighting Kit", "Air Conditioning", "Restroom", "Parking"], overview: "A mid-size stage with a permanent green screen and a motorised backdrop system, close to the city centre.", rating: 4.5, age: 12, rv: 2 },
    { title: "Noir Set Warehouse", category: "Film Stage", hourlyRate: 55, securityDeposit: 200, maxCapacity: 30, location: "Sonadanga, Khulna", seed: "noir-warehouse", amenities: ["Lighting Kit", "Backdrops", "Parking", "Kitchenette"], overview: "A raw industrial warehouse with high ceilings and a moody, cinematic look. Bring your own crew, we provide the space and power.", rating: 4.3, mine: true, age: 15, rv: 1 },
    { title: "The Quiet Mic Podcast Lounge", category: "Podcast Lounge", hourlyRate: 22, securityDeposit: 40, maxCapacity: 4, location: "Shaheb Bazar, Rajshahi", seed: "quiet-mic", amenities: ["Soundproofing", "Air Conditioning", "Wi-Fi", "Kitchenette"], overview: "A cozy, acoustically treated lounge with four broadcast microphones, a mixer and comfortable seating for relaxed conversations.", rating: 4.7, age: 1, rv: 3 },
    { title: "Echo Room Podcast Studio", category: "Podcast Lounge", hourlyRate: 28, securityDeposit: 50, maxCapacity: 5, location: "Dhanmondi, Dhaka", seed: "echo-room", amenities: ["Soundproofing", "Lighting Kit", "Wi-Fi", "Air Conditioning"], overview: "A video-ready podcast room with three cameras, studio lighting and a live-streaming setup.", rating: 4.8, age: 7, rv: 3 },
    { title: "Velvet Sound Recording Suite", category: "Music Suite", hourlyRate: 50, securityDeposit: 120, maxCapacity: 10, location: "Banani, Dhaka", seed: "velvet-suite", amenities: ["Soundproofing", "Air Conditioning", "Wi-Fi", "Restroom", "Kitchenette"], overview: "A professional recording suite with a vocal booth, a live room and a control room with analog and digital gear.", rating: 4.9, age: 4, rv: 4 },
    { title: "Rhythm Lab Rehearsal Suite", category: "Music Suite", hourlyRate: 24, securityDeposit: 60, maxCapacity: 8, location: "Sherpur Road, Bogura", seed: "rhythm-lab", amenities: ["Soundproofing", "Air Conditioning", "Parking"], overview: "A roomy rehearsal space with a full drum kit, guitar amps and PA system. Perfect for band practice and demo sessions.", rating: 4.4, age: 20, rv: 2 },
    { title: "Clay & Colour Workshop", category: "Workshop", hourlyRate: 18, securityDeposit: 30, maxCapacity: 15, location: "Boalia, Rajshahi", seed: "clay-colour", amenities: ["Natural Light", "Wi-Fi", "Restroom", "Kitchenette"], overview: "A bright, open workshop with long tables, easels and a pottery wheel. Suited to art classes, craft meetups and small exhibitions.", rating: 4.6, age: 6, rv: 2 },
    { title: "Print & Paper Art Workshop", category: "Workshop", hourlyRate: 20, securityDeposit: 40, maxCapacity: 12, location: "Kolatoli, Cox's Bazar", seed: "print-paper", amenities: ["Natural Light", "Air Conditioning", "Parking", "Restroom"], overview: "A creative workshop with screen-printing frames, a drying rack and storage shelves. Great for design classes and pop-up sessions.", rating: 4.2, age: 25, rv: 1 },
];

const hosts = [
    { name: "Maya Rahman", email: "maya.host@example.com" },
    { name: "Imran Hossain", email: "imran.host@example.com" },
    { name: "Sadia Islam", email: "sadia.host@example.com" },
];

async function seed() {
    const client = new MongoClient(process.env.MONGODB_URI!);
    await client.connect();
    const studios = client.db("studiospace").collection("studios");

    await studios.deleteMany({ seeded: true }); // safe to re-run

    const docs = data.map((d, i) => {
        const owner = d.mine ? { name: MY_NAME, email: MY_EMAIL } : hosts[i % hosts.length]!;
        return {
            title: d.title,
            category: d.category,
            hourlyRate: d.hourlyRate,
            securityDeposit: d.securityDeposit,
            maxCapacity: d.maxCapacity,
            location: d.location,
            image: img(d.seed), gallery: [2, 3, 4].map((n) => img(`${d.seed}-${n}`)),
            amenities: d.amenities,
            overview: d.overview,
            ownerName: owner.name,
            ownerEmail: owner.email,
            rating: d.rating,
            reviews: reviews(d.rv),
            createdAt: daysAgo(d.age),
            seeded: true,
        };
    });

    const result = await studios.insertMany(docs);
    console.log(`Inserted ${result.insertedCount} studios`);
    await client.close();
}

seed().catch(console.error);