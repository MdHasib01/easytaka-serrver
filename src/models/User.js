import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

export const ROLES = ['promoter', 'manager', 'admin', 'superadmin'];

/** A super admin can do everything an admin can (plus the super admin extras). */
export const isAdminRole = (role) => role === 'admin' || role === 'superadmin';

export function normalizeMobile(value) {
  return String(value ?? '').replace(/\D/g, '');
}

const userSchema = new mongoose.Schema(
  {
    fullName: { type: String, trim: true, maxlength: 80, default: '' },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address'],
    },
    mobile: {
      type: String,
      required: [true, 'Mobile number is required'],
      unique: true,
      set: normalizeMobile,
      validate: {
        validator: (v) => v.length >= 10 && v.length <= 15,
        message: 'Enter a valid mobile number (10-15 digits)',
      },
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: [6, 'Password must be at least 6 characters'],
      select: false,
    },
    role: { type: String, enum: ROLES, default: 'promoter', index: true },
    avatar: {
      url: { type: String, default: '' },
      publicId: { type: String, default: '' },
    },
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        ret.id = ret._id.toString();
        delete ret._id;
        delete ret.__v;
        delete ret.password;
        return ret;
      },
    },
  }
);

userSchema.pre('save', async function hashPassword() {
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, 12);
});

userSchema.methods.comparePassword = function comparePassword(candidate) {
  return bcrypt.compare(candidate, this.password);
};

export const User = mongoose.model('User', userSchema);
