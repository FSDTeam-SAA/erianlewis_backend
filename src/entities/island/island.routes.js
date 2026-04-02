import express from 'express';
import { adminMiddleware, verifyToken } from '../../core/middlewares/authMiddleware.js';
import {
  createIslandController,
  deleteIslandController,
  getAllIslandsController,
  getIslandByIdController,
  updateIslandController,
} from './island.controller.js';

const router = express.Router();

router.get('/', getAllIslandsController);
router.get('/:id', getIslandByIdController);

router.post('/', verifyToken, adminMiddleware, createIslandController);
router.put('/:id', verifyToken, adminMiddleware, updateIslandController);
router.delete('/:id', verifyToken, adminMiddleware, deleteIslandController);

export default router;
