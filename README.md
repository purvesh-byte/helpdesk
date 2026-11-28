# AI IT Helpdesk Assistant

An AI-powered IT Helpdesk Assistant designed to help employees resolve common IT issues, find relevant knowledge-base articles, and create or track support tickets through a simple web interface.

## Project Overview

The AI IT Helpdesk Assistant provides a centralized interface for handling common workplace IT support requests.

It combines knowledge-base retrieval, automated response generation, ticket management, and security controls to make IT support more efficient and consistent.

The application is designed with a focus on usability, reliability, secure handling of requests, and clear error handling.

## Key Features

- **AI-powered IT support:** Helps answer common IT questions.
- **Knowledge-base retrieval:** Uses available knowledge-base information to provide relevant answers.
- **Ticket management:** Supports creating and linking IT support tickets.
- **Security controls:** Includes protection against prompt injection and unsafe requests.
- **Sensitive information protection:** Masks password-related information.
- **Request validation:** Handles unsupported or unauthorized requests safely.
- **Retry handling:** Includes safeguards against duplicate ticket creation during retry scenarios.
- **Modern dashboard:** Provides a clean interface for interacting with the helpdesk.
- **Evaluation and testing:** Includes automated assessment scenarios and test coverage.

## Technologies Used

| Technology | Purpose |
|---|---|
| JavaScript (ES Modules) | Application logic |
| Node.js | Backend runtime |
| HTML5 | User interface structure |
| CSS3 | Styling and responsive layout |
| JSON | Configuration, knowledge-base, and demo data |
| Git | Version control |
| GitHub | Source code hosting |

## Project Structure

```text
AI-IT-Helpdesk-Assistant/
│
├── config/
│   ├── priorities.json
│   ├── rules.json
│   └── safety_rules.json
│
├── data/
│   ├── directory.json
│   ├── kb.json
│   └── tickets.json
│
├── public/
│   ├── index.html
│   ├── app.js
│   └── styles.css
│
├── scripts/
│   └── evaluate.mjs
│
├── src/
│   ├── assistant.mjs
│   ├── configLoader.mjs
│   ├── llmClient.mjs
│   ├── logger.mjs
│   ├── retrieval.mjs
│   ├── security.mjs
│   ├── store.mjs
│   └── ticketService.mjs
│
├── tests/
│   └── assessment.test.mjs
│
├── evaluation/
│   └── last-run.txt
│
├── server.js
├── package.json
└── README.md
```

## Installation and Setup

### Prerequisites

- Node.js (LTS version recommended)
- npm
- Git

### 1. Clone the repository

```bash
git clone https://github.com/purvesh-byte/helpdesk.git
```

### 2. Navigate to the project directory

```bash
cd helpdesk
```

### 3. Install dependencies

```bash
npm install
```

## Running the Application

Start the backend server:

```bash
node server.js
```

Open your browser and visit:

```text
http://127.0.0.1:3000
```

The helpdesk interface should now be available.

## Running Tests

Run the automated test suite:

```bash
npm test
```

Run the evaluation scenarios:

```bash
npm run eval
```

### Evaluation Results

The project was tested with the following results:

- **Automated tests:** 13 passed, 0 failed.
- **Evaluation scenarios:** 11 passed, 0 failed.

The scenarios cover knowledge-base responses, sensitive information masking, ticket linking, authorization refusals, prompt-injection protection, retry handling, and natural-language issue understanding.

## Security and Reliability

The application includes several safeguards:

- Prompt-injection detection and handling.
- Sanitization of untrusted knowledge-base content.
- Password masking in user requests.
- Refusal of unsupported or unauthorized actions.
- Ticket retry protection to avoid duplicate submissions.
- Safe handling of partial failures and unsupported requests.

## Screenshots and Demo

Add screenshots of the running application to a `screenshots/` folder.

Suggested screenshots:

1. Main dashboard
2. AI Helpdesk chat interface
3. Ticket management screen
4. Knowledge-base interface
5. Security and audit interface

Once screenshots are added, display them here using Markdown:

```markdown
## Screenshots

### Dashboard
![Dashboard](screenshots/dashboard.png)

### AI Assistant
![AI Assistant](screenshots/assistant.png)

### Ticket Management
![Tickets](screenshots/tickets.png)

### Knowledge Base
![Knowledge Base](screenshots/knowledge-base.png)

### Security and Audit
![Security](screenshots/security.png)
```

## Current Limitations

- The application may operate in deterministic fallback mode when a live LLM provider is not configured.
- The employee selector is a demonstration feature, not production single sign-on.
- Production deployment requires stronger authentication, authorization, and access controls.
- The included JSON data is intended for demonstration and evaluation.

## Future Improvements

- Integrate a production-ready LLM provider.
- Implement enterprise SSO and role-based access control.
- Connect to real IT service management platforms.
- Add persistent database storage.
- Improve analytics and reporting.
- Deploy the application to a cloud environment.

## Author

**Purvesh Kadam**

GitHub: [@purvesh-byte](https://github.com/purvesh-byte)

## License

This project was developed as part of an internship assignment.
