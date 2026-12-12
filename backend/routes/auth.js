const express = require('express');
const jwt = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
const User = require('../models/User');
const { auth } = require('../middleware/auth');
const { getJwtSecret } = require('../config/env');
const { ensureShowcaseEnvironment } = require('../services/guestShowcase');
const showcaseStore = require('../services/showcaseStore');

const router = express.Router();

// Generate JWT token
const generateToken = (userId) => {
  return jwt.sign({ userId }, getJwtSecret(), { expiresIn: '7d' });
};

const serializeAuthUser = (user) => {
  const payload = {
    _id: user._id,
    id: user._id,
    name: user.fullName,
    email: user.email,
    phone: user.phone,
    role: user.role,
    village: user.village,
    isVerified: user.isVerified
  };
  if (user.selectedPharmacy) {
    payload.selectedPharmacy = user.selectedPharmacy;
  }
  return payload;
};

// Register
router.post('/register', async (req, res) => {
  try {
    const { firstName, lastName, email, phone, password, role, village, age, gender, license, specialization, hospital, consultationFee, availableDays, selectedPharmacy } = req.body;

    if (!showcaseStore.isDatabaseConnected()) {
      const result = showcaseStore.registerFallbackUser({
        firstName,
        lastName,
        email,
        phone,
        role,
        village,
        age,
        gender,
        license,
        specialization,
        hospital,
        consultationFee,
        availableDays: availableDays || [],
        selectedPharmacy
      });
      if (result.conflict) {
        return res.status(400).json({ message: result.conflict });
      }
      const token = generateToken(result.user._id);
      return res.status(201).json({
        message: 'User registered successfully',
        token,
        user: serializeAuthUser(result.user)
      });
    }

    // Check if user already exists
    const existingUser = await User.findOne({ 
      $or: [{ phone }, ...(email ? [{ email }] : [])]
    });
    
    if (existingUser) {
      return res.status(400).json({ message: 'User already exists with this phone or email' });
    }

    // Additional validation for pharmacist role
    if (role === 'pharmacist') {
      if (!selectedPharmacy) {
        return res.status(400).json({ message: 'Pharmacy selection is required for pharmacist registration' });
      }
      
      if (!license) {
        return res.status(400).json({ message: 'Pharmacy license is required for pharmacist registration' });
      }
      
      // Check if pharmacy already has a pharmacist
      const existingPharmacist = await User.findOne({ 
        role: 'pharmacist', 
        selectedPharmacy: selectedPharmacy,
        isVerified: true 
      });
      
      if (existingPharmacist) {
        return res.status(400).json({ 
          message: 'This pharmacy already has a registered pharmacist. Only one pharmacist per pharmacy is allowed.' 
        });
      }
    }

    // Create user
    const userData = {
      firstName,
      lastName,
      phone,
      password,
      role,
      village
    };

    if (email) userData.email = email;
    if (role === 'patient') {
      userData.age = age;
      userData.gender = gender;
    } else if (role === 'doctor') {
      userData.license = license;
      userData.specialization = specialization;
      userData.hospital = hospital;
      userData.consultationFee = consultationFee;
      userData.availableDays = availableDays || [];
    } else if (role === 'pharmacist') {
      userData.selectedPharmacy = selectedPharmacy;
      userData.license = license;
      userData.isVerified = false; // Pharmacists need admin approval
    }

    const user = new User(userData);
    await user.save();

    const token = generateToken(user._id);

    res.status(201).json({
      message: 'User registered successfully',
      token,
      user: serializeAuthUser(user)
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ message: 'Server error during registration' });
  }
});

// Login
router.post('/login', [
  body('contact').notEmpty().withMessage('Phone or email is required'),
  body('password').notEmpty().withMessage('Password is required'),
  body('role').isIn(['patient', 'doctor', 'pharmacist', 'admin']).withMessage('Role is required')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { contact, password, role } = req.body;

    if (!showcaseStore.isDatabaseConnected()) {
      const user = showcaseStore.findUserByContactAndRole(contact, role);
      if (!user || (user.password && user.password !== password)) {
        return res.status(400).json({ message: 'Invalid credentials' });
      }
      const token = generateToken(user._id);
      return res.json({
        message: 'Login successful',
        token,
        user: serializeAuthUser(user)
      });
    }

    // Find user by phone or email
    const user = await User.findOne({
      $and: [
        { role },
        {
          $or: [
            { phone: contact },
            { email: contact }
          ]
        }
      ]
    });

    if (!user) {
      return res.status(400).json({ message: 'Invalid credentials' });
    }

    // Check password
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(400).json({ message: 'Invalid credentials' });
    }

    const token = generateToken(user._id);

    res.json({
      message: 'Login successful',
      token,
      user: serializeAuthUser(user)
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ message: 'Server error during login' });
  }
});

// Get current user
router.get('/me', auth, async (req, res) => {
  res.json({
    user: serializeAuthUser(req.user)
  });
});

// 1-click Guest Showcase login with seeded clinical records
router.post('/guest-login', async (req, res) => {
  try {
    const role = String(req.body?.role || 'patient').trim().toLowerCase();
    if (!['patient', 'doctor', 'pharmacist'].includes(role)) {
      return res.status(400).json({ message: 'Invalid showcase role. Choose patient, doctor, or pharmacist.' });
    }

    const { activeUser, showcasePatientId, showcaseDoctorId } = await ensureShowcaseEnvironment(role);
    const token = generateToken(activeUser._id);

    res.json({
      message: `Guest ${role} showcase session ready`,
      token,
      user: serializeAuthUser(activeUser),
      showcase: {
        role,
        patientId: showcasePatientId,
        doctorId: showcaseDoctorId
      }
    });
  } catch (error) {
    console.error('Guest showcase login error:', error);
    res.status(500).json({ message: 'Failed to prepare guest showcase account' });
  }
});

module.exports = router;