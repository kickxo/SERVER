const mongoose = require("mongoose");

const DeviceSchema = new mongoose.Schema({
  deskId: {
    type: String,
    unique: true,
    required: true
  },

  apiKey: {
    type: String,
    unique: true,
    required: true
  },

  online: {
    type: Boolean,
    default: false
  },

  lastSeen: {
    type: Date,
    default: Date.now
  }
});

module.exports = mongoose.model(
  "Device",
  DeviceSchema
);