import { createFilter, createPaginationInfo } from '../../lib/pagination.js';
import Island from './island.model.js';

export const createIsland = async ({ name }) => {
  if (!name) {
    throw new Error('Island name is required');
  }

  const existing = await Island.findOne({
    name: { $regex: `^${name}$`, $options: 'i' },
  });
  if (existing) {
    throw new Error('Island already exists');
  }

  const island = new Island({ name: name.trim() });
  return island.save();
};

export const getAllIslands = async ({ page = 1, limit = 10, search, date }) => {
  const numericPage = Number(page) || 1;
  const numericLimit = Number(limit) || 10;

  const filter = createFilter(search, date);
  const totalIslands = await Island.countDocuments(filter);
  const islands = await Island.find(filter)
    .sort({ createdAt: -1 })
    .skip((numericPage - 1) * numericLimit)
    .limit(numericLimit);

  const paginationInfo = createPaginationInfo(numericPage, numericLimit, totalIslands);
  return { islands, paginationInfo };
};

export const getIslandById = async (id) => {
  const island = await Island.findById(id);
  if (!island) {
    throw new Error('Island not found');
  }
  return island;
};

export const updateIsland = async ({ id, name }) => {
  const updateData = {};
  if (name) {
    updateData.name = name;
  }

  const island = await Island.findByIdAndUpdate(id, updateData, {
    new: true,
    runValidators: true,
  });

  if (!island) {
    throw new Error('Island not found');
  }

  return island;
};

export const deleteIsland = async (id) => {
  const island = await Island.findByIdAndDelete(id);
  if (!island) {
    throw new Error('Island not found');
  }
  return true;
};
