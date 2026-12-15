import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { POS_REMOTE_SCAN_STATUSES } from '@jersey-commerce/types';

export class CreateScannerPairDto {
  @ApiPropertyOptional({
    description: 'Absolute POS base URL used to build the QR link (e.g. https://admin.jerzyfy.in/pos)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  pairBaseUrl?: string;
}

export class ClaimScannerDto {
  @ApiPropertyOptional({ description: 'Long-lived pair token from the QR code' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  pairToken?: string;

  @ApiPropertyOptional({ description: '6-character code when the phone is already logged in' })
  @IsOptional()
  @IsString()
  @MinLength(6)
  @MaxLength(6)
  shortCode?: string;

  @ApiPropertyOptional({ description: 'Optional device label shown on the register' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  deviceName?: string;
}

export class SubmitRemoteScanDto {
  @ApiProperty({ description: 'Client-generated scan id used for dedupe' })
  @IsString()
  @MinLength(8)
  @MaxLength(80)
  scanId!: string;

  @ApiProperty({ description: 'Raw barcode / QR payload' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  rawValue!: string;
}

export class RemoteScanOutcomeDto {
  @ApiProperty()
  @IsString()
  @MinLength(8)
  @MaxLength(80)
  scanId!: string;

  @ApiProperty({ enum: POS_REMOTE_SCAN_STATUSES })
  @IsIn([...POS_REMOTE_SCAN_STATUSES])
  status!: (typeof POS_REMOTE_SCAN_STATUSES)[number];

  @ApiProperty()
  @IsString()
  @MaxLength(240)
  message!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  productName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  variantLabel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  price?: string;
}

export class DisconnectScannerDto {
  @ApiPropertyOptional({ description: 'Disconnect one phone; omit to disconnect all' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  sessionId?: string;
}
