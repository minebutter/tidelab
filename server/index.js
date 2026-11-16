const express = require('express');
const mongoose = require('mongoose');
const dotenv = require('dotenv');
const bcrypt = require('bcryptjs');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');
const path = require('path');
const user = require('./models/user');

dotenv.config();

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

mongoose.connect(process.env.MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true })
    .then(() => console.log('MongoDB connected'))
    .catch(err => console.error('MongoDB connection error:', err));

function checkAuth(req, res, next) {
    const sessionCookie = req.cookies.session;

    if (!sessionCookie) {
        return res.redirect('/login.html');
    }

    User.findOne({ sessionCookie }, (err, user) => {
        if (err || !user) {
            return res.redirect('/login.html');
        }
        req.user = user;  //  user data
        next();
    });
}
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
