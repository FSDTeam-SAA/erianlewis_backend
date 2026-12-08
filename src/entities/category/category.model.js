import mongoose from 'mongoose';
import auditPlugin from '../auditLog/auditLog.plugin.js';

const CategorySchema = new mongoose.Schema({
  name:   { type: String, required: true, unique: true, trim: true },
  status: { type: String, enum: ['active', 'inactive'], default: 'active' },
}, { timestamps: true });

// Activity log: record every admin create / update / delete.
CategorySchema.plugin(auditPlugin, { entityType: 'category', label: (doc) => doc?.name || '' });

const Category = mongoose.model('Category', CategorySchema);
export default Category;