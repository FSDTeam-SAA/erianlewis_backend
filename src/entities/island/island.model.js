import mongoose from 'mongoose';
import auditPlugin from '../auditLog/auditLog.plugin.js';

const IslandSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
  },
  { timestamps: true }
);

// Activity log: record every admin create / update / delete.
IslandSchema.plugin(auditPlugin, { entityType: 'island', label: (doc) => doc?.name || '' });

const Island = mongoose.models.Island || mongoose.model('Island', IslandSchema);

export default Island;
