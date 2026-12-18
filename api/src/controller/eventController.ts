import { NextFunction, Request, Response, Router } from 'express';
import { AuthMiddleware } from '../middleware/authMiddleware';
import { EventService } from '../service/eventService';
import { ReservationService } from '../service/reservationService';
import { HttpError } from '../types';
import { parseId } from '../util/parseId';
import {parseObjectBody} from '../util/parseObjectBody';

export class EventController {
  public readonly router: Router;

  constructor(
    private readonly eventService: EventService,
    private readonly reservationService: ReservationService,
    private readonly authMiddleware: AuthMiddleware
  ) {
    this.router = Router();
    this.registerRoutes();
  }

  private registerRoutes(): void {
    const { authenticate, requireRole } = this.authMiddleware;
    const organizerOnly = [authenticate, requireRole('ORGANIZER')];

    this.router.get('/events', this.listEvents);
    this.router.get('/events/my', ...organizerOnly, this.listMyEvents);
    this.router.get('/events/:eventId', this.getEvent);
    this.router.post('/events', ...organizerOnly, this.createEvent);
    this.router.patch('/events/:eventId', ...organizerOnly, this.updateEvent);
    this.router.delete('/events/:eventId', ...organizerOnly, this.deleteEvent);

    // Verifier management
    this.router.get('/events/:eventId/verifiers', ...organizerOnly, this.listVerifiers);
    this.router.post('/events/:eventId/verifiers', ...organizerOnly, this.addVerifier);
    this.router.patch('/events/:eventId/verifiers/:userId', ...organizerOnly, this.updateVerifier);
    this.router.delete('/events/:eventId/verifiers/:userId', ...organizerOnly, this.removeVerifier);

    // Event reservations overview for organizer
    this.router.get('/events/:eventId/reservations', ...organizerOnly, this.getEventReservations);
  }


  private listEvents = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const upcoming = req.query.upcoming === 'true';
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const events = await this.eventService.listEvents({ upcoming, search });
      res.json(events);
    } catch (err) {
      next(err);
    }
  };

  private listMyEvents = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const events = await this.eventService.listOrganizerEvents(req.user!.userId);
      res.json(events);
    } catch (err) {
      next(err);
    }
  };

  private getEvent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const eventId = parseId(req.params.eventId, 'eventId');
      const event = await this.eventService.getEventById(eventId);
      res.json(event);
    } catch (err) {
      next(err);
    }
  };

  private createEvent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = parseObjectBody(req.body);
      if (typeof body.name !== 'string' || typeof body.start !== 'string' || typeof body.end !== 'string') {
        throw new HttpError(400, 'Name, start, and end must be strings');
      }
      if (body.description !== undefined && body.description !== null && typeof body.description !== 'string') {
        throw new HttpError(400, 'Description must be a string');
      }
      if (typeof body.slots !== 'number' || typeof body.price !== 'number') {
        throw new HttpError(400, 'Slots and price must be numbers');
      }

      const event = await this.eventService.createEvent(req.user!.userId, {
        name: body.name,
        description: body.description ?? undefined,
        start: body.start,
        end: body.end,
        slots: body.slots,
        price: body.price,
      });
      res.status(201).json(event);
    } catch (err) {
      next(err);
    }
  };

  private updateEvent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const eventId = parseId(req.params.eventId, 'eventId');
      const body = parseObjectBody(req.body);
      const updates: {
        name?: string;
        description?: string | null;
        start?: string;
        end?: string;
        slots?: number;
        price?: number;
      } = {};

      if (body.name !== undefined) {
        if (typeof body.name !== 'string') throw new HttpError(400, 'Name must be a string');
        updates.name = body.name;
      }
      if (body.description !== undefined) {
        if (body.description !== null && typeof body.description !== 'string') {
          throw new HttpError(400, 'Description must be a string or null');
        }
        updates.description = body.description;
      }
      if (body.start !== undefined) {
        if (typeof body.start !== 'string') throw new HttpError(400, 'Start must be a string');
        updates.start = body.start;
      }
      if (body.end !== undefined) {
        if (typeof body.end !== 'string') throw new HttpError(400, 'End must be a string');
        updates.end = body.end;
      }
      if (body.slots !== undefined) {
        if (typeof body.slots !== 'number') throw new HttpError(400, 'Slots must be a number');
        updates.slots = body.slots;
      }
      if (body.price !== undefined) {
        if (typeof body.price !== 'number') throw new HttpError(400, 'Price must be a number');
        updates.price = body.price;
      }

      const event = await this.eventService.updateEvent(eventId, req.user!.userId, updates);
      res.json(event);
    } catch (err) {
      next(err);
    }
  };

  private deleteEvent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const eventId = parseId(req.params.eventId, 'eventId');
      await this.eventService.deleteEvent(eventId, req.user!.userId);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };

  private listVerifiers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const eventId = parseId(req.params.eventId, 'eventId');
      const verifiers = await this.eventService.listVerifiers(eventId, req.user!.userId);
      res.json(verifiers);
    } catch (err) {
      next(err);
    }
  };

  private addVerifier = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const eventId = parseId(req.params.eventId, 'eventId');
      const body = parseObjectBody(req.body);
      if (typeof body.userId !== 'number' || !Number.isInteger(body.userId) || body.userId <= 0) {
        throw new HttpError(400, 'Valid userId is required');
      }
      if (typeof body.start !== 'string' || typeof body.end !== 'string') {
        throw new HttpError(400, 'Start and end must be strings');
      }

      const permission = await this.eventService.addVerifier(eventId, req.user!.userId, {
        userId: body.userId,
        start: body.start,
        end: body.end,
      });
      res.status(201).json(permission);
    } catch (err) {
      next(err);
    }
  };

  private updateVerifier = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const eventId = parseId(req.params.eventId, 'eventId');
      const targetUserId = parseId(req.params.userId, 'userId');
      const body = parseObjectBody(req.body);
      if (typeof body.start !== 'string' || typeof body.end !== 'string') {
        throw new HttpError(400, 'Start and end must be strings');
      }

      const updated = await this.eventService.updateVerifier(eventId, req.user!.userId, targetUserId, {
        start: body.start,
        end: body.end,
      });
      res.json(updated);
    } catch (err) {
      next(err);
    }
  };

  private removeVerifier = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const eventId = parseId(req.params.eventId, 'eventId');
      const targetUserId = parseId(req.params.userId, 'userId');
      await this.eventService.removeVerifier(eventId, req.user!.userId, targetUserId);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };

  private getEventReservations = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const eventId = parseId(req.params.eventId, 'eventId');
      const reservations = await this.reservationService.getEventReservations(
        eventId,
        req.user!.userId
      );
      res.json(reservations);
    } catch (err) {
      next(err);
    }
  };
}