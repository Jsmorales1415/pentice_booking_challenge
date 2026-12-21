export function buildOpenApiSpec(port: number) {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Pentice Booking Confirmation Delivery API',
      version: '1.0.0',
      description:
        'Resilient booking confirmation service with unique 5-character alphanumeric codes, async file persistence (no database), out-of-band delivery with exponential backoff, and idempotent guest-device acknowledgement.',
    },
    servers: [
      {
        url: `http://localhost:${port}`,
        description: 'Local development server',
      },
    ],
    tags: [
      {
        name: 'Core Booking API',
        description: 'Challenge core endpoints (POST /bookings and GET /:code)',
      },
      {
        name: 'Guest Device Simulator',
        description:
          'Control simulated guest phones (ONLINE, OFFLINE, DROP_NEXT_ACK, MANUAL_ACK) and inspect delivered inboxes',
      },
      {
        name: 'Delivery Observability',
        description: 'Inspect outbox deliveries, attempt audit trails, manual ACK, and immediate retry',
      },
      {
        name: 'System',
        description: 'Health check and real-time event inspection',
      },
    ],
    paths: {
      '/bookings': {
        post: {
          tags: ['Core Booking API'],
          summary: 'Create a booking and trigger out-of-band confirmation delivery',
          description:
            'Generates a unique 5-character lowercase alphanumeric confirmation code, persists it asynchronously, and enqueues out-of-band delivery. Strictly omits confirmationCode from the HTTP response. Idempotent by reservationId.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/CreateBookingRequest' },
                examples: {
                  emailBooking: {
                    summary: 'Email confirmation (default or explicit)',
                    value: {
                      reservationId: 'R123',
                      guest: 'ana@example.com',
                      channel: 'email',
                    },
                  },
                  smsBooking: {
                    summary: 'SMS confirmation',
                    value: {
                      reservationId: 'R124',
                      guest: '+15551234567',
                      channel: 'sms',
                    },
                  },
                },
              },
            },
          },
          responses: {
            '202': {
              description: 'Booking accepted; out-of-band confirmation delivery initiated',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/CreateBookingResponse' },
                },
              },
            },
            '200': {
              description: 'Idempotent replay for an already-registered reservationId (no duplicate sent)',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/CreateBookingResponse' },
                },
              },
            },
            '400': {
              description: 'Invalid request payload',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                },
              },
            },
            '409': {
              description: 'reservationId already exists for a different guest',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                },
              },
            },
          },
        },
      },
      '/bookings/{reservationId}/contact': {
        patch: {
          tags: ['Core Booking API'],
          summary: 'Change guest contact/channel before acknowledgement',
          description:
            'Atomically updates the booking and outbox target to a new email or SMS contact before acknowledgement, increments contactVersion, cancels/aborts in-flight or scheduled attempts to the old contact, and delivers only to the new contact. Returns 409 if already acknowledged.',
          parameters: [
            {
              name: 'reservationId',
              in: 'path',
              required: true,
              schema: { type: 'string', example: 'R123' },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ChangeContactRequest' },
                examples: {
                  switchToSms: {
                    summary: 'Redirect delivery to SMS',
                    value: { guest: '+15551234567', channel: 'sms' },
                  },
                  switchToEmail: {
                    summary: 'Redirect delivery to a new email',
                    value: { guest: 'ana.new@example.com', channel: 'email' },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Contact updated and delivery redirected',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ChangeContactResponse' },
                },
              },
            },
            '400': {
              description: 'Invalid contact format for channel',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                },
              },
            },
            '404': {
              description: 'Reservation not found',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                },
              },
            },
            '409': {
              description: 'Confirmation already acknowledged; contact cannot be redirected',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                },
              },
            },
          },
        },
      },
      '/{code}': {
        get: {
          tags: ['Core Booking API'],
          summary: 'Resolve a 5-character confirmation code to booking details',
          description: 'Lookup is case-insensitive (e.g., A2B34 resolves to a2b34).',
          parameters: [
            {
              name: 'code',
              in: 'path',
              required: true,
              description: '5-character alphanumeric confirmation code',
              schema: {
                type: 'string',
                pattern: '^[a-zA-Z0-9]{5}$',
                example: 'a2b34',
              },
            },
          ],
          responses: {
            '200': {
              description: 'Booking details found',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/BookingRecord' },
                },
              },
            },
            '400': {
              description: 'Malformed confirmation code (must be 5 alphanumeric characters)',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                },
              },
            },
            '404': {
              description: 'Booking not found for this confirmation code',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                },
              },
            },
          },
        },
      },
      '/api/simulator/guests': {
        get: {
          tags: ['Guest Device Simulator'],
          summary: 'List all simulated guest devices and their received inboxes',
          responses: {
            '200': {
              description: 'Simulated guest devices',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      guests: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/GuestDeviceState' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/api/simulator/guests/{guest}': {
        get: {
          tags: ['Guest Device Simulator'],
          summary: 'Get simulated device state and inbox for a specific guest',
          parameters: [
            {
              name: 'guest',
              in: 'path',
              required: true,
              schema: { type: 'string', example: 'ana@example.com' },
            },
          ],
          responses: {
            '200': {
              description: 'Guest device state',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/GuestDeviceState' },
                },
              },
            },
            '404': {
              description: 'Guest device not yet registered',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                },
              },
            },
          },
        },
        put: {
          tags: ['Guest Device Simulator'],
          summary: 'Set simulated network/device mode for a guest',
          description:
            'Use OFFLINE to test backoff retries, DROP_NEXT_ACK to simulate ACK loss and prove idempotent deduplication, MANUAL_ACK to require explicit ACK via /api/deliveries/{deliveryId}/ack, or ONLINE to auto-acknowledge and immediately wake pending retries.',
          parameters: [
            {
              name: 'guest',
              in: 'path',
              required: true,
              schema: { type: 'string', example: 'ana@example.com' },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/UpdateGuestDeviceRequest' },
                examples: {
                  offline: {
                    summary: 'Take guest phone offline',
                    value: { mode: 'OFFLINE' },
                  },
                  online: {
                    summary: 'Bring guest phone online',
                    value: { mode: 'ONLINE', simulatedLatencyMs: 120 },
                  },
                  dropNextAck: {
                    summary: 'Drop next ACK (proves no duplicate receipt)',
                    value: { mode: 'DROP_NEXT_ACK' },
                  },
                  manualAck: {
                    summary: 'Require manual acknowledgement',
                    value: { mode: 'MANUAL_ACK' },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Updated guest device state',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/GuestDeviceState' },
                },
              },
            },
          },
        },
      },
      '/api/deliveries': {
        get: {
          tags: ['Delivery Observability'],
          summary: 'List all confirmation deliveries and attempt audit trails',
          responses: {
            '200': {
              description: 'All delivery records',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      deliveries: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/DeliveryRecord' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/api/deliveries/{deliveryId}': {
        get: {
          tags: ['Delivery Observability'],
          summary: 'Get delivery details and attempt history',
          parameters: [
            {
              name: 'deliveryId',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': {
              description: 'Delivery record',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/DeliveryRecord' },
                },
              },
            },
            '404': {
              description: 'Delivery not found',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                },
              },
            },
          },
        },
      },
      '/api/deliveries/{deliveryId}/ack': {
        post: {
          tags: ['Delivery Observability'],
          summary: 'Manually acknowledge receipt of a delivery',
          description: 'Idempotent ACK endpoint used in MANUAL_ACK mode or webhook callback testing.',
          parameters: [
            {
              name: 'deliveryId',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': {
              description: 'Delivery marked DELIVERED',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/DeliveryRecord' },
                },
              },
            },
            '404': {
              description: 'Delivery not found',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                },
              },
            },
          },
        },
      },
      '/api/deliveries/{deliveryId}/retry': {
        post: {
          tags: ['Delivery Observability'],
          summary: 'Trigger an immediate retry for a pending delivery',
          parameters: [
            {
              name: 'deliveryId',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': {
              description: 'Retry triggered',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/DeliveryRecord' },
                },
              },
            },
            '404': {
              description: 'Delivery not found',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                },
              },
            },
          },
        },
      },
      '/health': {
        get: {
          tags: ['System'],
          summary: 'Service health and delivery queue metrics',
          responses: {
            '200': {
              description: 'Service is healthy',
            },
          },
        },
      },
      '/api/events/recent': {
        get: {
          tags: ['System'],
          summary: 'Get recent real-time delivery & simulator events',
          responses: {
            '200': {
              description: 'Recent events list',
            },
          },
        },
      },
    },
    components: {
      schemas: {
        CreateBookingRequest: {
          type: 'object',
          required: ['reservationId', 'guest'],
          additionalProperties: true,
          properties: {
            reservationId: { type: 'string', example: 'R123' },
            guest: { type: 'string', example: 'ana@example.com' },
            channel: {
              type: 'string',
              enum: ['email', 'sms'],
              description: 'Optional; inferred from guest format if omitted',
              example: 'email',
            },
          },
        },
        CreateBookingResponse: {
          type: 'object',
          properties: {
            reservationId: { type: 'string', example: 'R123' },
            guest: { type: 'string', example: 'ana@example.com' },
            channel: { type: 'string', enum: ['email', 'sms'] },
            contactVersion: { type: 'integer', example: 1 },
            deliveryId: { type: 'string', example: 'del_2b7b1f0a-...' },
            status: { type: 'string', enum: ['PENDING', 'IN_FLIGHT', 'DELIVERED'] },
            idempotentReplay: { type: 'boolean', example: false },
            message: {
              type: 'string',
              example: 'Booking accepted; confirmation will be delivered out-of-band.',
            },
          },
        },
        ChangeContactRequest: {
          type: 'object',
          required: ['guest'],
          properties: {
            guest: { type: 'string', example: '+15551234567' },
            channel: {
              type: 'string',
              enum: ['email', 'sms'],
              description: 'Optional; inferred from guest format if omitted',
            },
          },
        },
        ChangeContactResponse: {
          type: 'object',
          properties: {
            reservationId: { type: 'string', example: 'R123' },
            guest: { type: 'string', example: '+15551234567' },
            channel: { type: 'string', enum: ['email', 'sms'] },
            contactVersion: { type: 'integer', example: 2 },
            deliveryId: { type: 'string' },
            status: { type: 'string', enum: ['PENDING', 'IN_FLIGHT', 'DELIVERED'] },
            redirected: { type: 'boolean', example: true },
            message: { type: 'string' },
          },
        },
        BookingRecord: {
          type: 'object',
          additionalProperties: true,
          properties: {
            confirmationCode: { type: 'string', example: 'a2b34' },
            reservationId: { type: 'string', example: 'R123' },
            guest: { type: 'string', example: 'ana@example.com' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        DeliveryAttempt: {
          type: 'object',
          properties: {
            attemptNumber: { type: 'integer', example: 1 },
            startedAt: { type: 'string', format: 'date-time' },
            finishedAt: { type: 'string', format: 'date-time' },
            outcome: {
              type: 'string',
              enum: ['ACKED', 'FAILED', 'TIMEOUT', 'AWAITING_MANUAL_ACK'],
            },
            error: { type: 'string' },
            latencyMs: { type: 'integer', example: 120 },
          },
        },
        DeliveryRecord: {
          type: 'object',
          properties: {
            deliveryId: { type: 'string' },
            reservationId: { type: 'string', example: 'R123' },
            confirmationCode: { type: 'string', example: 'a2b34' },
            guest: { type: 'string', example: 'ana@example.com' },
            status: { type: 'string', enum: ['PENDING', 'IN_FLIGHT', 'DELIVERED'] },
            attempts: {
              type: 'array',
              items: { $ref: '#/components/schemas/DeliveryAttempt' },
            },
            nextRetryAt: { type: 'string', format: 'date-time', nullable: true },
            deliveredAt: { type: 'string', format: 'date-time', nullable: true },
            stalled: { type: 'boolean' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        GuestInboxItem: {
          type: 'object',
          properties: {
            deliveryId: { type: 'string' },
            confirmationCode: { type: 'string', example: 'a2b34' },
            reservationId: { type: 'string', example: 'R123' },
            receivedAt: { type: 'string', format: 'date-time' },
            ackedAt: { type: 'string', format: 'date-time', nullable: true },
            duplicateAttemptsSuppressed: { type: 'integer', example: 0 },
          },
        },
        GuestDeviceState: {
          type: 'object',
          properties: {
            guest: { type: 'string', example: 'ana@example.com' },
            mode: {
              type: 'string',
              enum: ['ONLINE', 'OFFLINE', 'DROP_NEXT_ACK', 'MANUAL_ACK'],
            },
            simulatedLatencyMs: { type: 'integer', example: 120 },
            inbox: {
              type: 'array',
              items: { $ref: '#/components/schemas/GuestInboxItem' },
            },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        UpdateGuestDeviceRequest: {
          type: 'object',
          required: ['mode'],
          properties: {
            mode: {
              type: 'string',
              enum: ['ONLINE', 'OFFLINE', 'DROP_NEXT_ACK', 'MANUAL_ACK'],
            },
            channel: {
              type: 'string',
              enum: ['email', 'sms'],
              description: 'Optional; inferred from guest format if omitted',
            },
            simulatedLatencyMs: { type: 'integer', minimum: 0, maximum: 10000 },
          },
        },
        ErrorResponse: {
          type: 'object',
          properties: {
            error: { type: 'string' },
            message: { type: 'string' },
            details: {},
          },
        },
      },
    },
  };
}
