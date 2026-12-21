# BhashaConnect AI 🎙️🇮🇳

Autonomous **Hinglish, Hindi, and English** voice-first customer support agent built for Indian D2C retail, powered by **AWS Serverless & Generative AI** with real-time **Amazon DynamoDB** execution.

🔗 **Live Demo:** [https://bhashaconnect-ai.vercel.app/](https://bhashaconnect-ai.vercel.app/)  
💻 **Source Code:** [https://github.com/adityachourasiya30-ship-it/BhashaConnect-AI](https://github.com/adityachourasiya30-ship-it/BhashaConnect-AI)

## 🏗️ Architecture Flow
`Next.js Frontend (Vercel)` ➔ `AWS Lambda (FastAPI + Mangum)` ➔ `Amazon Bedrock` + `Amazon DynamoDB` + `Amazon Polly`

## ✨ Key Features
- **Code-Mixed Multilingual Understanding:** Handles natural Hinglish, Hindi, and English customer queries seamlessly.
- **Live Order Execution:** Real-time order tracking, delivery address updates, cancellation/refund initiation, and issue escalation directly in **Amazon DynamoDB**.
- **Natural Indian Voice Synthesis:** Uses **Amazon Polly** (with Web Speech API fallback) for instant spoken responses.
- **Serverless Cloud Deployment:** Zero-server backend on **AWS Lambda** connected to a **Vercel** frontend.
