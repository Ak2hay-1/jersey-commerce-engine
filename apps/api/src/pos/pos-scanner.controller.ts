import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/public.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { TenantScoped } from '../common/guards/tenant.guard';
import type { AuthPrincipal } from '../common/context/request-context';
import {
  ClaimScannerDto,
  CreateScannerPairDto,
  DisconnectScannerDto,
  RemoteScanOutcomeDto,
  SubmitRemoteScanDto,
} from './dto/scanner.dto';
import { OptionalStaffJwtGuard } from './optional-staff-jwt.guard';
import { PosScannerSessionGuard, type ScannerAuthedRequest } from './pos-scanner.guard';
import { PosScannerService } from './pos-scanner.service';

@Controller('pos/scanner')
@ApiTags('pos-scanner')
export class PosScannerController {
  constructor(private readonly scanners: PosScannerService) {}

  @Post('pair')
  @TenantScoped()
  @RequirePermissions('pos.access')
  @ApiOperation({ summary: 'Create a short-lived phone scanner pairing offer for this register' })
  createPair(@CurrentUser() actor: AuthPrincipal, @Body() dto: CreateScannerPairDto) {
    return this.scanners.createPairOffer(actor, dto.pairBaseUrl);
  }

  @Get('pair')
  @TenantScoped()
  @RequirePermissions('pos.access')
  @ApiOperation({ summary: 'List paired phone scanners and any active pairing offer' })
  pairStatus(@CurrentUser() actor: AuthPrincipal) {
    return this.scanners.getPairStatus(actor);
  }

  @Post('presence')
  @TenantScoped()
  @RequirePermissions('pos.access')
  @ApiOperation({ summary: 'Heartbeat that the desktop register is listening for remote scans' })
  presence(@CurrentUser() actor: AuthPrincipal) {
    return this.scanners.touchPresence(actor);
  }

  @Post('disconnect')
  @TenantScoped()
  @RequirePermissions('pos.access')
  @ApiOperation({ summary: 'Disconnect one or all phone scanners from this register' })
  disconnect(@CurrentUser() actor: AuthPrincipal, @Body() dto: DisconnectScannerDto) {
    return this.scanners.disconnect(actor, dto.sessionId);
  }

  @Post('outcome')
  @TenantScoped()
  @RequirePermissions('pos.access')
  @ApiOperation({ summary: 'Desktop reports the cart outcome for a remote scan' })
  outcome(@CurrentUser() actor: AuthPrincipal, @Body() dto: RemoteScanOutcomeDto) {
    return this.scanners.reportOutcome(actor, dto);
  }

  @Public()
  @Post('claim')
  @UseGuards(OptionalStaffJwtGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Claim a pairing offer (QR token or short code) and start a scanner session' })
  claim(@Body() dto: ClaimScannerDto, @Req() request: ScannerAuthedRequest) {
    return this.scanners.claim({
      pairToken: dto.pairToken,
      shortCode: dto.shortCode,
      deviceName: dto.deviceName,
      actor: request.user ?? null,
    });
  }

  @Public()
  @Get('session')
  @UseGuards(PosScannerSessionGuard)
  @ApiBearerAuth('scanner-session')
  @ApiOperation({ summary: 'Get the current phone scanner session and register online status' })
  session(@Req() request: ScannerAuthedRequest) {
    const session = request.scannerSession;
    if (!session) {
      throw new UnauthorizedException('Scanner session required.');
    }
    return this.scanners.getSessionView(session);
  }

  @Public()
  @Post('scans')
  @UseGuards(PosScannerSessionGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiBearerAuth('scanner-session')
  @ApiOperation({ summary: 'Submit a barcode/QR scan from the phone to the paired register' })
  submitScan(@Req() request: ScannerAuthedRequest, @Body() dto: SubmitRemoteScanDto) {
    const session = request.scannerSession;
    if (!session) {
      throw new UnauthorizedException('Scanner session required.');
    }
    return this.scanners.submitScan(session, dto.scanId, dto.rawValue);
  }
}
