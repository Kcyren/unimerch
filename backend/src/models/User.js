// src/models/User.js
// Base User class — OOP model representing a UniMerch system user.
// Extended by StudentUser and SellerUser for role-specific attributes.

class User {
  constructor({ user_id, name, email, role, is_verified, created_at }) {
    this.userId    = user_id;
    this.name      = name;
    this.email     = email;
    this.role      = role;          // 'student'|'class_president'|'faculty'|'seller'|
                                    // 'finance_handler'|'cashier'|'bao'|'registrar'|'guest'
    this.isVerified = is_verified;
    this.createdAt  = created_at;
  }

  // Returns a safe public-facing object (no password hash)
  toJSON() {
    return {
      userId:    this.userId,
      name:      this.name,
      email:     this.email,
      role:      this.role,
      isVerified: this.isVerified,
      createdAt:  this.createdAt,
    };
  }
}

// ── StudentUser extends User ──────────────────────────────────────────────────
class StudentUser extends User {
  constructor(userRow, profileRow) {
    super(userRow);
    this.studentId          = profileRow?.student_id         ?? null;
    this.course             = profileRow?.course             ?? null;
    this.section            = profileRow?.section            ?? null;
    this.corFileUrl         = profileRow?.cor_file_url       ?? null;
    this.verificationStatus = profileRow?.verification_status ?? 'pending';
    this.disciplinaryStatus = profileRow?.disciplinary_status ?? 'clear';
  }

  toJSON() {
    return {
      ...super.toJSON(),
      studentId:          this.studentId,
      course:             this.course,
      section:            this.section,
      verificationStatus: this.verificationStatus,
      disciplinaryStatus: this.disciplinaryStatus,
    };
  }
}

// ── SellerUser extends User ───────────────────────────────────────────────────
class SellerUser extends User {
  constructor(userRow, profileRow) {
    super(userRow);
    this.storeName   = profileRow?.store_name   ?? null;
    this.sellerType  = profileRow?.seller_type  ?? null;
    this.royaltyRate = profileRow?.royalty_rate ?? 0;
  }

  toJSON() {
    return {
      ...super.toJSON(),
      storeName:   this.storeName,
      sellerType:  this.sellerType,
      royaltyRate: this.royaltyRate,
    };
  }
}

module.exports = { User, StudentUser, SellerUser };
