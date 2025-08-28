// server.js

const express = require('express');
const bcrypt = require('bcryptjs'); // For password hashing
const dotenv = require('dotenv'); // To load environment variables from .env file
const path = require('path'); // To serve static files
const mysql = require('mysql2/promise'); // MySQL driver
const nodemailer = require('nodemailer'); // Nodemailer for sending emails

// Load environment variables
dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '..', 'insurance')));

// --- Database Connection (MySQL) ---
const dbConfig = {
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
};

let dbConnection;

async function connectDB() {
    try {
        dbConnection = await mysql.createConnection(dbConfig);
        console.log('MySQL connected successfully!');
        await dbConnection.execute(`
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                username VARCHAR(255) NOT NULL UNIQUE,
                email VARCHAR(255) NOT NULL UNIQUE,
                password VARCHAR(255) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);
        console.log('Users table checked/created.');
        // Call the email verification function here after the DB connection is ready
        await verifyEmailTransporter();
    } catch (err) {
        console.error('MySQL connection error:', err);
        process.exit(1);
    }
}

connectDB();


// --- Nodemailer Transporter Setup (SendGrid) ---
const transporter = nodemailer.createTransport({
    host: 'smtp.sendgrid.net', // The SMTP host for SendGrid
    port: 587, // The port for SendGrid
    secure: false, // Use TLS
    auth: {
        user: 'apikey', // The username for SendGrid is 'apikey'
        pass: process.env.EMAIL_PASS // The API Key
    }
});

// --- Function to verify email transporter connection ---
async function verifyEmailTransporter() {
    console.log('Verifying Nodemailer transporter credentials...');
    try {
        await transporter.verify();
        console.log('Nodemailer transporter is ready to send mail!');
    } catch (error) {
        console.error('Nodemailer transporter verification failed!');
        console.error('Error message:', error.message);
        console.error('Check your EMAIL_USER and EMAIL_PASS in the .env file.');
        // Don't exit the process so the rest of the server can still run
    }
}

// --- Registration Endpoint ---
app.post('/api/register', async (req, res, next) => {
    const { username, email, password } = req.body;

    if (!username || !email || !password) {
        return res.status(400).json({ message: 'All fields are required.' });
    }
    if (password.length < 6) {
        return res.status(400).json({ message: 'Password must be at least 6 characters long.' });
    }
    if (!email.includes('@') || !email.includes('.')) {
        return res.status(400).json({ message: 'Invalid email format.' });
    }

    try {
        if (!dbConnection) {
            return res.status(500).json({ message: 'Database not ready. Please try again.' });
        }

        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        console.log('User registration attempt:', { username, email, hashedPassword });

        const [result] = await dbConnection.execute(
            'INSERT INTO users (username, email, password) VALUES (?, ?, ?)',
            [username, email, hashedPassword]
        );

        res.status(201).json({ message: 'User registered successfully!' });

    } catch (error) {
        console.error('Registration error:', error);
        if (error.code === 'ER_DUP_ENTRY') {
            if (error.message.includes('username')) {
                return res.status(409).json({ message: 'Username already exists.' });
            } else if (error.message.includes('email')) {
                return res.status(409).json({ message: 'Email already exists.' });
            }
            return res.status(409).json({ message: 'Username or Email already exists.' });
        }
        next(error);
    }
});


// --- Login Endpoint ---
app.post('/api/login', async (req, res, next) => {
    console.log('Login request received.');
    const { username, password } = req.body;

    if (!username || !password) {
        return res.status(400).json({ message: 'Username and password are required.' });
    }

    try {
        if (!dbConnection) {
            return res.status(500).json({ message: 'Database not ready. Please try again.' });
        }
        console.log('Attempting to query database for user:', username);

        const [users] = await dbConnection.execute(
            'SELECT * FROM users WHERE username = ? OR email = ?',
            [username, username]
        );
        console.log('Database query result:', users);

        const user = users[0];

        if (!user) {
            console.log('Login attempt failed: User not found for', username);
            return res.status(401).json({ message: 'Invalid username or password.' });
        }
        console.log('User found:', user.username);

        console.log('Comparing passwords for user:', user.username);
        const isMatch = await bcrypt.compare(password, user.password);
        console.log('Password comparison result:', isMatch);

        if (!isMatch) {
            console.log('Login attempt failed: Incorrect password for', username);
            return res.status(401).json({ message: 'Invalid username or password.' });
        }

        console.log('User login successful:', { username: user.username, email: user.email });
        res.status(200).json({ message: 'Login successful!', username: user.username });

    } catch (error) {
        console.error('Login endpoint caught an error:', error);
        next(error);
    }
});


// --- Contact Form Submission Endpoint (using Nodemailer) ---
app.post('/api/contact-email', async (req, res, next) => {
    const { name, email, phone, service, message } = req.body;
    
    console.log('Contact form submission received:', { name, email, phone, service, message });
    
    if (!process.env.SENDER_EMAIL || !process.env.EMAIL_PASS || !process.env.RECEIVER_EMAIL) {
        console.error('Email credentials are not configured in the .env file.');
        return res.status(500).json({ success: false, message: 'Email service is not configured on the server. Please contact support.' });
    }

    try {
        const mailOptions = {
            from: process.env.SENDER_EMAIL,
            to: process.env.RECEIVER_EMAIL,
            subject: `New Contact Form Inquiry from ${name}`,
            html: `
                <p>You have received a new contact form submission from your website.</p>
                <ul>
                    <li><strong>Name:</strong> ${name}</li>
                    <li><strong>Email:</strong> ${email}</li>
                    <li><strong>Phone Number:</strong> ${phone}</li>
                    <li><strong>Interested Service:</strong> ${service}</li>
                    <li><strong>Message:</strong> ${message}</li>
                </ul>
            `
        };

        console.log('Attempting to send email...');
        await transporter.sendMail(mailOptions);
        console.log('Email sent successfully!');
        
        res.status(200).json({ success: true, message: 'Form submitted and email sent successfully.' });
    } catch (error) {
        console.error('Error sending email:', error.message);
        console.error('Full Nodemailer error details:', error);
        
        res.status(500).json({ success: false, message: 'Failed to send email. Please check your server logs for details.' });
    }
});


// --- Profile Endpoint ---
app.get('/api/profile/:username', async (req, res, next) => {
    const { username } = req.params;
    
    // Log the incoming profile request
    console.log(`Profile request received for user: ${username}`);
    
    try {
        if (!dbConnection) {
            console.error("Database connection not established yet.");
            return res.status(500).json({ message: 'Database not ready. Please try again.' });
        }

        const [users] = await dbConnection.execute(
            'SELECT id, username, email FROM users WHERE username = ?',
            [username]
        );

        const user = users[0];

        if (!user) {
            console.log('Profile fetch failed: User not found for', username);
            return res.status(404).json({ message: 'User not found.' });
        }

        const dummyPolicies = [
            { id: 101, type: 'Life Insurance', status: 'Active', amount: '₹1,000,000', nextPayment: '2025-08-15' },
            { id: 102, type: 'Health Insurance', status: 'Active', amount: '₹500,000', nextPayment: '2025-09-01' },
            { id: 103, type: 'Auto Insurance', status: 'Expired', amount: '₹200,000', nextPayment: 'N/A' },
            { id: 104, type: 'Travel Insurance', status: 'Upcoming', amount: '₹100,000', nextPayment: '2025-11-10' }
        ];

        const policiesDone = dummyPolicies.filter(p => p.status === 'Active' || p.status === 'Expired');
        const upcomingPolicies = dummyPolicies.filter(p => p.status === 'Upcoming');

        res.status(200).json({
            profile: {
                username: user.username,
                email: user.email
            },
            policiesDone: policiesDone,
            upcomingPolicies: upcomingPolicies
        });

    } catch (error) {
        console.error('Profile fetch error:', error);
        next(error);
    }
});


// --- Serve ALL HTML files ---
app.get('/:page.html', (req, res) => {
    const page = req.params.page;
    res.sendFile(path.join(__dirname, '..', 'insurance', `${page}.html`));
});

// Redirect root to index.html
app.get('/', (req, res) => {
    res.redirect('/index.html');
});

// --- Global Error Handler ---
app.use((err, req, res, next) => {
    console.error('A global error was caught:', err.stack);
    res.status(500).json({
        success: false,
        message: 'An unexpected server error occurred. Please check the server logs.'
    });
});


// Start the server
app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    console.log(`Open http://localhost:${PORT}/index.html to start.`);
    verifyEmailTransporter();
});
