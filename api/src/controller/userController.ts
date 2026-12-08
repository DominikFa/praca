import { NextFunction, Request, Response, Router } from 'express';
import { AuthMiddleware } from '../middleware/authMiddleware';
import { UserService } from '../service/userService';
import { HttpError } from '../types';

export class UserController {
  public readonly router: Router;

  constructor(
    private readonly userService: UserService,
    private readonly authMiddleware: AuthMiddleware
  ) {
    this.router = Router();
    this.registerRoutes();
  }

  private registerRoutes(): void {
    this.router.post('/users/register', this.register);
    this.router.post('/users/login', this.login);
    this.router.get('/users/me', this.authMiddleware.authenticate, this.getMe);
    this.router.patch('/users/me', this.authMiddleware.authenticate, this.updateMe);
    this.router.get('/users/search', this.authMiddleware.authenticate, this.searchUsers);
  }

  private getObjectBody(req: Request): Record<string, unknown> {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      throw new HttpError(400, 'Request body must be a JSON object');
    }
    return req.body as Record<string, unknown>;
  }

  private register = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = this.getObjectBody(req);
      const { name, login, password } = body;

      if (typeof name !== 'string' || typeof login !== 'string' || typeof password !== 'string') {
        throw new HttpError(400, 'Name, email, and password must be strings');
      }

      const result = await this.userService.register(name, login, password);
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  };

  private login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = this.getObjectBody(req);
      const { login, password } = body;

      if (typeof login !== 'string' || typeof password !== 'string') {
        throw new HttpError(400, 'Email and password are required');
      }

      const result = await this.userService.login(login, password);
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      next(err);
    }
  };

  private getMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const profile = await this.userService.getProfile(req.user!.userId);
      res.setHeader('Cache-Control', 'no-store');
      res.json(profile);
    } catch (err) {
      next(err);
    }
  };

  private updateMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = this.getObjectBody(req);
      const updates: { name?: string; password?: string } = {};

      if (body.name !== undefined) {
        if (typeof body.name !== 'string') {
          throw new HttpError(400, 'Name must be a string');
        }
        updates.name = body.name;
      }

      if (body.password !== undefined) {
        if (typeof body.password !== 'string') {
          throw new HttpError(400, 'Password must be a string');
        }
        updates.password = body.password;
      }

      const updated = await this.userService.updateProfile(req.user!.userId, updates);
      res.setHeader('Cache-Control', 'no-store');
      res.json(updated);
    } catch (err) {
      next(err);
    }
  };

  private searchUsers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const query = typeof req.query.name === 'string' ? req.query.name : '';
      const users = await this.userService.searchByName(query, req.user!.userId);
      res.json(users);
    } catch (err) {
      next(err);
    }
  };
}