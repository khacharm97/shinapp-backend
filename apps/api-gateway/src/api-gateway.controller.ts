import {
  Body,
  Controller,
  Post,
  Put,
  Get,
  Delete,
  UseGuards,
  UseFilters,
  Request,
  Inject,
  Param,
  Query,
  Res,
  UseInterceptors,
  UploadedFile,
  UploadedFiles,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { ClientProxy, MessagePattern, Payload } from '@nestjs/microservices';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname, join } from 'path';
import * as fs from 'fs';
import { firstValueFrom } from 'rxjs';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { Roles } from './common/decorators/roles.decorator';
import { Role } from '@prisma/client';
import { ApiExcludeEndpoint, ApiOperation, ApiQuery, ApiBody } from '@nestjs/swagger';

import { GoogleAuthGuard } from './common/guards/google-auth.guard';
import { GoogleCallbackFilter } from './common/filters/google-callback.filter';
import { NotificationsGateway } from './notifications.gateway';

import { R2StorageService } from './r2-storage.service';
import { toHttpException } from './common/utils/rpc-error.util';
import sharp from 'sharp';

const MAX_BRIGADE_IMAGE_SIZE = 5 * 1024 * 1024; // 5 MB
const BRIGADE_IMAGE_MAX_DIMENSION = 1600; // px; used as a page banner
const BRIGADE_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// Fits the picture within 1600x1600 (never enlarging) and applies the EXIF
// rotation, so phone photos aren't stored sideways or at full camera size.
async function shrinkBrigadeImage(file: Express.Multer.File): Promise<Express.Multer.File> {
  const buffer = await sharp(file.buffer)
    .rotate()
    .resize(BRIGADE_IMAGE_MAX_DIMENSION, BRIGADE_IMAGE_MAX_DIMENSION, {
      fit: 'inside',
      withoutEnlargement: true,
    })
    .toBuffer();
  return { ...file, buffer, size: buffer.length };
}

@Controller('auth')
export class ApiGatewayController {
  private readonly logger = new Logger(ApiGatewayController.name);

  constructor(
    @Inject('AUTH_SERVICE') private readonly authService: ClientProxy,
    @Inject('MASTERS_SERVICE') private readonly mastersService: ClientProxy,
    @Inject('NOTIFICATIONS_SERVICE') private readonly notificationsService: ClientProxy,
    private readonly notificationsGateway: NotificationsGateway,
    private readonly r2StorageService: R2StorageService,
  ) {}

  @Get('google')
  @UseGuards(GoogleAuthGuard)
  @ApiOperation({ summary: 'Initiate Google OAuth flow' })
  async googleAuth(@Request() req) {
    // Initiates the Google OAuth flow
  }

  @Get('google/callback')
  @UseGuards(GoogleAuthGuard)
  @UseFilters(GoogleCallbackFilter)
  @ApiOperation({ summary: 'Google OAuth callback' })
  async googleAuthRedirect(@Request() req, @Res() res) {
    // googleUser comes from the GoogleStrategy validate method
    const googleUser = req.user;

    // Pass the state back to the auth service
    googleUser.role = req.query.state;

    // Send user data to auth microservice to get/create user and JWT
    const result = await firstValueFrom(
      this.authService.send({ cmd: 'google-login' }, googleUser),
    );

    // Redirect back to frontend with the token
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    return res.redirect(
      `${frontendUrl}/auth/callback?token=${result.access_token}`,
    );
  }

  @Post('register')
  @ApiOperation({ summary: 'Register a new user' })
  async register(@Body() body: any) {
    try {
      return await firstValueFrom(
        this.authService.send({ cmd: 'register' }, body),
      );
    } catch (err) {
      throw toHttpException(err);
    }
  }

  @Post('login')
  @ApiOperation({ summary: 'Login a user' })
  async login(@Body() body: any) {
    try {
      return await firstValueFrom(
        this.authService.send({ cmd: 'login' }, body),
      );
    } catch (err) {
      throw toHttpException(err);
    }
  }

  @Get('skills')
  @ApiOperation({ 
    summary: 'Get list of skills',
    description: 'Returns a list of skills ordered alphabetically by their English name. If approvedOnly=false, it returns all skills including those pending approval.'
  })
  @ApiQuery({ 
    name: 'approvedOnly', 
    required: false, 
    type: String, 
    description: 'If true (default), returns only skills approved by an admin. If false, returns all skills including pending ones.' 
  })
  async getSkills(@Query('approvedOnly') approvedOnly: string = 'true') {
    return firstValueFrom(
      this.mastersService.send(
        { cmd: 'get-skills' },
        { approvedOnly: approvedOnly === 'true' },
      ),
    );
  }

  @Post('skills/suggest')
  @ApiOperation({ summary: 'Suggest a new skill' })
  async suggestSkill(@Body() body: any) {
    return firstValueFrom(
      this.mastersService.send({ cmd: 'suggest-skill' }, body),
    );
  }

  @Get('masters')
  @ApiOperation({ summary: 'Get a list of masters with filtering and pagination' })
  async getMasters(
    @Query('page') page: string = '1',
    @Query('limit') limit: string = '10',
    @Query('search') search?: string,
    @Query('regionId') regionId?: string,
    @Query('cityId') cityId?: string,
    @Query('topRated') topRated?: string,
    @Query('availableNow') availableNow?: string,
    @Query('sortBy') sortBy?: string,
    @Query('skills') skills?: string,
    @Query('minRating') minRating?: string,
    @Query('maxRating') maxRating?: string,
    @Query('priceUnit') priceUnit?: string,
    @Query('minPrice') minPrice?: string,
    @Query('maxPrice') maxPrice?: string,
  ) {
    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 10;

    const result: any = await firstValueFrom(
      this.mastersService.send(
        { cmd: 'get-masters' },
        {
          page: pageNum,
          limit: limitNum,
          search,
          regionId,
          cityId,
          topRated: topRated === 'true',
          availableNow: availableNow === 'true',
          sortBy: sortBy === 'rating' ? 'rating' : undefined,
          ...parseRangeFilters({
            skills,
            minRating,
            maxRating,
            priceUnit,
            minPrice,
            maxPrice,
          }),
        },
      ),
    );
    if (result?.items) {
      result.items = await this.attachOnlineStatus(result.items);
    }
    return result;
  }

  @Get('masters/:id')
  @ApiOperation({ summary: 'Get a master profile by ID' })
  async getMasterById(@Param('id') id: string) {
    return firstValueFrom(
      this.mastersService.send({ cmd: 'get-master-by-id' }, { id }),
    );
  }

  @Get('users/:id')
  @ApiOperation({ summary: 'Get the public profile of any user by ID' })
  async getPublicUserById(@Param('id') id: string) {
    return firstValueFrom(
      this.mastersService.send({ cmd: 'get-public-user' }, { id }),
    );
  }

  @Get('brigades/:id')
  @ApiOperation({ summary: 'Get a brigade by ID' })
  async getBrigadeById(@Param('id') id: string) {
    return firstValueFrom(
      this.mastersService.send({ cmd: 'get-brigade-by-id' }, { id }),
    );
  }

  @Get('search')
  @ApiOperation({ summary: 'Global search for masters' })
  async globalSearch(
    @Query('page') page: string = '1',
    @Query('limit') limit: string = '10',
    @Query('search') search?: string,
    @Query('regionId') regionId?: string,
    @Query('cityId') cityId?: string,
    @Query('topRated') topRated?: string,
    @Query('availableNow') availableNow?: string,
    @Query('sortBy') sortBy?: string,
    @Query('skills') skills?: string,
    @Query('minRating') minRating?: string,
    @Query('maxRating') maxRating?: string,
    @Query('priceUnit') priceUnit?: string,
    @Query('minPrice') minPrice?: string,
    @Query('maxPrice') maxPrice?: string,
  ) {
    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 10;

    const result: any = await firstValueFrom(
      this.mastersService.send(
        { cmd: 'global-search' },
        {
          page: pageNum,
          limit: limitNum,
          search,
          regionId,
          cityId,
          topRated: topRated === 'true',
          availableNow: availableNow === 'true',
          sortBy: sortBy === 'rating' ? 'rating' : undefined,
          ...parseRangeFilters({
            skills,
            minRating,
            maxRating,
            priceUnit,
            minPrice,
            maxPrice,
          }),
        },
      ),
    );
    if (result?.masters?.items) {
      result.masters.items = await this.attachOnlineStatus(
        result.masters.items,
      );
    }
    return result;
  }

  @Get('search/brigades')
  @ApiOperation({ summary: 'Search brigades' })
  async searchBrigades(
    @Query('page') page: string = '1',
    @Query('limit') limit: string = '10',
    @Query('search') search?: string,
    @Query('regionId') regionId?: string,
    @Query('cityId') cityId?: string,
    @Query('topRated') topRated?: string,
    @Query('availableNow') availableNow?: string,
    @Query('sortBy') sortBy?: string,
    @Query('skills') skills?: string,
    @Query('minRating') minRating?: string,
    @Query('maxRating') maxRating?: string,
  ) {
    const range = parseRangeFilters({ skills, minRating, maxRating });
    return firstValueFrom(
      this.mastersService.send(
        { cmd: 'search-brigades' },
        {
          page: parseInt(page, 10) || 1,
          limit: Math.min(parseInt(limit, 10) || 10, 50),
          search,
          regionId,
          cityId,
          topRated: topRated === 'true',
          availableNow: availableNow === 'true',
          sortBy:
            sortBy === 'rating' || sortBy === 'members' || sortBy === 'jobs'
              ? sortBy
              : undefined,
          skills: range.skills,
          minRating: range.minRating,
          maxRating: range.maxRating,
        },
      ),
    );
  }

  /** Stamps `isOnline` onto each master based on whether they have a live socket connected. */
  private async attachOnlineStatus(items: any[]): Promise<any[]> {
    const onlineIds = await this.notificationsGateway.getOnlineUserIds(
      items.map((item) => item.id),
    );
    return items.map((item) => ({ ...item, isOnline: onlineIds.has(item.id) }));
  }

  @Get('test-profile/:id')
  @ApiOperation({ summary: 'Test getting a profile by ID' })
  async testProfile(@Param('id') id: string) {
    const result = await firstValueFrom(
      this.authService.send({ cmd: 'get-profile' }, { userId: id }),
    );
    return result;
  }

  @UseGuards(JwtAuthGuard)
  @Get('profile')
  @ApiOperation({ summary: 'Get current user profile' })
  async getProfile(@Request() req) {
    console.log('API Gateway getProfile called with req.user:', req.user);
    const result = await firstValueFrom(
      this.authService.send({ cmd: 'get-profile' }, { userId: req.user.id }),
    );
    console.log('Microservice returned:', result);
    return result;
  }

  @UseGuards(JwtAuthGuard)
  @Put('profile')
  @ApiOperation({ summary: 'Update current user profile' })
  updateProfile(@Request() req, @Body() body: any) {
    return this.authService.send(
      { cmd: 'update-profile' },
      { userId: req.user.id, profileData: body },
    );
  }

  @UseGuards(JwtAuthGuard)
  @Post('profile/avatar')
  @ApiOperation({ summary: 'Upload avatar for current user' })
  @UseInterceptors(FileInterceptor('file'))
  async uploadAvatar(
    @Request() req,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) {
      throw new Error('File not found');
    }

    const avatarUrl = await this.r2StorageService.uploadFile(file, 'avatars');
    
    const result = await firstValueFrom(
      this.authService.send(
        { cmd: 'update-avatar' },
        { userId: req.user.id, avatarUrl },
      ),
    );
    return result;
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.MASTER)
  @Post('profile/portfolio')
  @ApiOperation({ summary: 'Create a new portfolio entry with images' })
  @UseInterceptors(FilesInterceptor('images', 3))
  async createPortfolio(
    @Request() req,
    @UploadedFiles() files: Array<Express.Multer.File>,
    @Body() body: any,
  ) {
    let imageUrls: string[] = [];
    if (files && files.length > 0) {
      const uploadPromises = files.map(file => this.r2StorageService.uploadFile(file, 'portfolios'));
      imageUrls = await Promise.all(uploadPromises);
    }

    const portfolioData = {
      title: body.title,
      description: body.description,
      order: body.order ? parseInt(body.order, 10) : 0,
      imageUrls,
    };

    return firstValueFrom(
      this.authService.send(
        { cmd: 'create-portfolio' },
        { userId: req.user.id, portfolioData },
      ),
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.MASTER)
  @Delete('profile/portfolio/:id')
  @ApiOperation({ summary: 'Delete a portfolio entry' })
  async deletePortfolio(@Request() req, @Param('id') id: string) {
    return firstValueFrom(
      this.authService.send(
        { cmd: 'delete-portfolio' },
        { userId: req.user.id, portfolioId: id },
      ),
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.MASTER)
  @Post('profile/brigade')
  @ApiOperation({ summary: 'Create a new Brigade and invite members' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', example: 'Super Builders' },
        invites: { type: 'array', items: { type: 'string' }, example: ['test@example.com'] },
      },
    },
  })
  async createBrigade(@Request() req, @Body() body: { name: string; about?: string; invites: string[] }) {
    const result = await firstValueFrom(
      this.mastersService.send(
        { cmd: 'create-brigade' },
        { ownerId: req.user.id, name: body.name, about: body.about, invites: body.invites || [] },
      ),
    );
    if (result && result.error) {
      throw new BadRequestException(result.error);
    }
    return result;
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.MASTER)
  @Get('profile/brigade')
  @ApiOperation({ summary: 'Get all brigades owned by the current master' })
  async getBrigades(@Request() req) {
    return firstValueFrom(
      this.mastersService.send({ cmd: 'get-brigades' }, { ownerId: req.user.id }),
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.MASTER)
  @Get('profile/brigade/invitees')
  @ApiOperation({ summary: 'Search masters to invite into a brigade (by name, email or phone)' })
  async searchBrigadeInvitees(
    @Request() req,
    @Query('search') search?: string,
    @Query('brigadeId') brigadeId?: string,
    @Query('limit') limit?: string,
  ) {
    return firstValueFrom(
      this.mastersService.send(
        { cmd: 'search-brigade-invitees' },
        {
          requesterId: req.user.id,
          search: search || '',
          brigadeId: brigadeId || undefined,
          limit: limit ? parseInt(limit, 10) : undefined,
        },
      ),
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.MASTER)
  @Delete('profile/brigade/:id')
  @ApiOperation({ summary: 'Delete a brigade' })
  async deleteBrigade(@Request() req, @Param('id') id: string) {
    const result = await firstValueFrom(
      this.mastersService.send(
        { cmd: 'delete-brigade' },
        { ownerId: req.user.id, brigadeId: id }
      ),
    );
    if (result && result.error) {
      throw new BadRequestException(result.error);
    }
    if (result?.imageUrl) {
      await this.r2StorageService.deleteFile(result.imageUrl);
    }
    return { success: true };
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.MASTER)
  @Post('profile/brigade/:id/image')
  @ApiOperation({ summary: "Upload or replace a brigade's picture (owner only)" })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_BRIGADE_IMAGE_SIZE },
      fileFilter: (_req, file, cb) => {
        if (!BRIGADE_IMAGE_MIME_TYPES.includes(file.mimetype)) {
          return cb(new BadRequestException('Unsupported image type'), false);
        }
        cb(null, true);
      },
    }),
  )
  async uploadBrigadeImage(
    @Request() req,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');

    const imageUrl = await this.r2StorageService.uploadFile(
      await shrinkBrigadeImage(file),
      'brigades',
    );
    const result = await firstValueFrom(
      this.mastersService.send(
        { cmd: 'update-brigade-image' },
        { ownerId: req.user.id, brigadeId: id, imageUrl },
      ),
    );
    if (result?.error) {
      // Not the owner, or no such brigade: don't leave the upload behind.
      await this.r2StorageService.deleteFile(imageUrl);
      throw new BadRequestException(result.error);
    }
    if (result.previousImageUrl) {
      await this.r2StorageService.deleteFile(result.previousImageUrl);
    }
    return { imageUrl };
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.MASTER)
  @Delete('profile/brigade/:id/image')
  @ApiOperation({ summary: "Remove a brigade's picture (owner only)" })
  async deleteBrigadeImage(@Request() req, @Param('id') id: string) {
    const result = await firstValueFrom(
      this.mastersService.send(
        { cmd: 'update-brigade-image' },
        { ownerId: req.user.id, brigadeId: id, imageUrl: null },
      ),
    );
    if (result?.error) {
      throw new BadRequestException(result.error);
    }
    if (result.previousImageUrl) {
      await this.r2StorageService.deleteFile(result.previousImageUrl);
    }
    return { imageUrl: null };
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.MASTER)
  @Put('profile/brigade/:id')
  @ApiOperation({ summary: 'Update a brigade' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        name: { type: 'string', example: 'Updated Builders' },
        invites: { type: 'array', items: { type: 'string' }, example: ['new@example.com'] },
        removeMemberIds: { type: 'array', items: { type: 'string' }, example: ['uuid'] },
      },
    },
  })
  async updateBrigade(@Request() req, @Param('id') id: string, @Body() body: { name: string; about?: string; invites: string[]; removeMemberIds: string[] }) {
    const result = await firstValueFrom(
      this.mastersService.send(
        { cmd: 'update-brigade' },
        {
          ownerId: req.user.id,
          brigadeId: id,
          name: body.name,
          about: body.about,
          invites: body.invites || [],
          removeMemberIds: body.removeMemberIds || [] 
        }
      ),
    );
    if (result && result.error) {
      throw new BadRequestException(result.error);
    }
    return result;
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.MASTER, Role.USER)
  @Post('profile/brigade/invite/:brigadeId/accept')
  @ApiOperation({ summary: 'Accept a brigade invite' })
  async acceptBrigadeInvite(@Request() req, @Param('brigadeId') brigadeId: string) {
    const result = await firstValueFrom(
      this.mastersService.send(
        { cmd: 'accept-brigade-invite' },
        { userId: req.user.id, brigadeId }
      ),
    );
    if (result && result.error) {
      throw new BadRequestException(result.error);
    }
    return result;
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.MASTER, Role.USER)
  @Post('profile/brigade/invite/:brigadeId/reject')
  @ApiOperation({ summary: 'Reject a brigade invite' })
  async rejectBrigadeInvite(@Request() req, @Param('brigadeId') brigadeId: string) {
    const result = await firstValueFrom(
      this.mastersService.send(
        { cmd: 'reject-brigade-invite' },
        { userId: req.user.id, brigadeId }
      ),
    );
    if (result && result.error) {
      throw new BadRequestException(result.error);
    }
    return result;
  }

  @UseGuards(JwtAuthGuard)
  @Get('notifications')
  @ApiOperation({ summary: 'Get user notifications' })
  async getNotifications(@Request() req) {
    return firstValueFrom(
      this.notificationsService.send({ cmd: 'get-notifications' }, { userId: req.user.id }),
    );
  }

  @UseGuards(JwtAuthGuard)
  @Put('notifications/read-all')
  @ApiOperation({ summary: 'Mark all notifications as read' })
  async markAllNotificationsRead(@Request() req) {
    return firstValueFrom(
      this.notificationsService.send(
        { cmd: 'mark-all-notifications-read' },
        { userId: req.user.id }
      ),
    );
  }

  @UseGuards(JwtAuthGuard)
  @Put('notifications/:id/read')
  @ApiOperation({ summary: 'Mark a notification as read' })
  async markNotificationRead(@Request() req, @Param('id') id: string) {
    return firstValueFrom(
      this.notificationsService.send(
        { cmd: 'mark-notification-read' },
        { userId: req.user.id, notificationId: id }
      ),
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiExcludeEndpoint()
  @Get('admin-only')
  getAdminData(@Request() req) {
    return { message: 'Welcome to the admin area!', user: req.user };
  }

  @MessagePattern({ cmd: 'send-ws-notification' })
  handleSendWsNotification(@Payload() data: { userId: string; notification: any }) {
    this.logger.log(
      `send-ws-notification received for user ${data?.userId} (type ${data?.notification?.type})`,
    );
    this.notificationsGateway.sendNotificationToUser(data.userId, data.notification);
    return { success: true };
  }

  @MessagePattern({ cmd: 'send-ws-event' })
  handleSendWsEvent(@Payload() data: { userId: string; event: string; payload: any }) {
    this.logger.log(
      `send-ws-event received for user ${data?.userId} (event ${data?.event})`,
    );
    this.notificationsGateway.sendEventToUser(data.userId, data.event, data.payload);
    return { success: true };
  }
}

/** Parses the skills / rating / price query params shared by masters and search. */
function parseRangeFilters(q: {
  skills?: string;
  minRating?: string;
  maxRating?: string;
  priceUnit?: string;
  minPrice?: string;
  maxPrice?: string;
}) {
  const num = (v?: string) => {
    if (v === undefined || v.trim() === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const skills = q.skills
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    skills: skills?.length ? skills : undefined,
    minRating: num(q.minRating),
    maxRating: num(q.maxRating),
    priceUnit:
      q.priceUnit === 'daily' || q.priceUnit === 'sqm'
        ? (q.priceUnit as 'daily' | 'sqm')
        : undefined,
    minPrice: num(q.minPrice),
    maxPrice: num(q.maxPrice),
  };
}
